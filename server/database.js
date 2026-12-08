import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DATABASE_PATH = String.raw`D:\ST_GOLD_COVERING\data\salary.db`;
const SCHEMA_VERSION = 2;
const COPY_TABLES = [
  {
    name: "Staff",
    columns: ["id", "staff_code", "name", "phone", "daily_salary_paise", "joining_date", "status", "created_at", "updated_at", "deactivated_date"],
  },
  {
    name: "Attendance",
    columns: ["id", "staff_id", "working_date", "status", "notes", "created_by", "created_at", "updated_at"],
  },
  {
    name: "DailySalaryRecords",
    columns: ["id", "staff_id", "attendance_id", "working_date", "salary_paise", "notes", "voided", "created_at", "updated_at"],
  },
  {
    name: "SalaryPayments",
    columns: ["id", "request_id", "staff_id", "salary_record_id", "amount_paise", "method", "payment_date", "gpay_transaction_id", "notes", "status", "reversed_at", "reversal_reason", "reversed_by", "created_by", "created_at"],
  },
  {
    name: "AuditLogs",
    columns: ["id", "admin_id", "action", "entity_type", "entity_id", "details", "created_at"],
  },
];

export function openDatabase(filePath = DATABASE_PATH) {
  const inMemory = filePath === ":memory:";
  if (filePath === DATABASE_PATH && process.platform !== "win32") {
    throw new Error(`The required database path ${DATABASE_PATH} is a Windows D: drive path. This app will not use a different storage location.`);
  }

  let db;
  try {
    if (!inMemory) fs.mkdirSync(path.dirname(filePath), { recursive: true });
    db = new DatabaseSync(filePath);
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;");
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version > SCHEMA_VERSION) {
      throw new Error(`Database schema version ${version} is newer than this app supports (${SCHEMA_VERSION}). Update the app; the database was not changed.`);
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS AdminUsers (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL DEFAULT '',
          password_salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS AppSettings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS Staff (
          id TEXT PRIMARY KEY,
          staff_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          daily_salary_paise INTEGER NOT NULL CHECK (daily_salary_paise > 0),
          joining_date TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deactivated_date TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS Attendance (
          id TEXT PRIMARY KEY,
          staff_id TEXT NOT NULL REFERENCES Staff(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          working_date TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('worked', 'absent')),
          notes TEXT NOT NULL DEFAULT '',
          created_by INTEGER NOT NULL REFERENCES AdminUsers(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (staff_id, id),
          UNIQUE (staff_id, working_date)
        );

        CREATE TABLE IF NOT EXISTS DailySalaryRecords (
          id TEXT PRIMARY KEY,
          staff_id TEXT NOT NULL REFERENCES Staff(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          attendance_id TEXT NOT NULL UNIQUE REFERENCES Attendance(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          working_date TEXT NOT NULL,
          salary_paise INTEGER NOT NULL CHECK (salary_paise > 0),
          notes TEXT NOT NULL DEFAULT '',
          voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (staff_id, id),
          UNIQUE (staff_id, working_date),
          FOREIGN KEY (staff_id, attendance_id) REFERENCES Attendance(staff_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS SalaryPayments (
          id TEXT PRIMARY KEY,
          request_id TEXT NOT NULL UNIQUE,
          staff_id TEXT NOT NULL REFERENCES Staff(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          salary_record_id TEXT NOT NULL REFERENCES DailySalaryRecords(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
          method TEXT NOT NULL CHECK (method IN ('CASH', 'GPAY')),
          payment_date TEXT NOT NULL,
          gpay_transaction_id TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
          reversed_at TEXT NOT NULL DEFAULT '',
          reversal_reason TEXT NOT NULL DEFAULT '',
          reversed_by INTEGER REFERENCES AdminUsers(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          created_by INTEGER NOT NULL REFERENCES AdminUsers(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (staff_id, salary_record_id) REFERENCES DailySalaryRecords(staff_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS AuditLogs (
          id TEXT PRIMARY KEY,
          admin_id INTEGER NOT NULL REFERENCES AdminUsers(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          details TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_staff_status_name ON Staff(status, name);
        CREATE INDEX IF NOT EXISTS idx_attendance_date ON Attendance(working_date, status);
        CREATE INDEX IF NOT EXISTS idx_daily_salary_date ON DailySalaryRecords(working_date, voided);
        CREATE INDEX IF NOT EXISTS idx_salary_payments_date ON SalaryPayments(payment_date, status);
        CREATE INDEX IF NOT EXISTS idx_salary_payments_record ON SalaryPayments(salary_record_id, status);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON AuditLogs(created_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_gpay_transaction
          ON SalaryPayments(gpay_transaction_id)
          WHERE method = 'GPAY' AND gpay_transaction_id <> '';
      `);
      const adminColumns = db.prepare("PRAGMA table_info(AdminUsers)").all();
      if (!adminColumns.some((column) => column.name === "email")) {
        db.exec("ALTER TABLE AdminUsers ADD COLUMN email TEXT NOT NULL DEFAULT ''");
      }
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_email
        ON AdminUsers(email COLLATE NOCASE)
        WHERE email <> '';
      `);
      if (version < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    const check = db.prepare("PRAGMA quick_check").get();
    if (check.quick_check !== "ok") throw new Error(`SQLite integrity check failed: ${check.quick_check}`);
    return db;
  } catch (error) {
    if (db) {
      try { db.close(); } catch (closeError) {
        console.error("Could not close the failed SQLite connection:", closeError.message);
      }
    }
    if (error.message.includes("newer than this app supports") || error.message.includes("integrity check failed")) throw error;
    throw new Error(`Cannot open the local salary database at ${filePath}. Confirm that the D: drive is connected and writable. No alternate or cloud storage was used. ${error.message}`);
  }
}

export function getSessionSecret(db) {
  const existing = db.prepare("SELECT value FROM AppSettings WHERE key = 'session_secret'").get();
  if (existing) return existing.value;
  const secret = crypto.randomBytes(48).toString("base64url");
  db.prepare("INSERT INTO AppSettings (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}

export function transaction(db, callback) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch (rollbackError) {
      console.error("SQLite transaction rollback failed:", rollbackError.message);
    }
    throw error;
  }
}

export function createDatabaseBackup(db, backupDirectory, namePrefix = "salary-backup") {
  fs.mkdirSync(backupDirectory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `${namePrefix}-${stamp}.db`;
  const destination = path.join(backupDirectory, fileName);
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, Buffer.from(db.serialize()), { flag: "wx" });
    fs.renameSync(temporary, destination);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch (cleanupError) {
      console.error("Could not remove temporary database backup file:", cleanupError.message);
    }
    throw new Error(`Could not create the local database backup at ${destination}: ${error.message}`);
  }
  return { fileName, path: destination, size: fs.statSync(destination).size };
}

export function listDatabaseBackups(backupDirectory) {
  if (!fs.existsSync(backupDirectory)) return [];
  return fs.readdirSync(backupDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^salary-backup-[\dTZ-]+\.db$/.test(entry.name))
    .map((entry) => {
      const fullPath = path.join(backupDirectory, entry.name);
      const stats = fs.statSync(fullPath);
      return { fileName: entry.name, size: stats.size, createdAt: stats.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function restoreBusinessData(db, backupPath, afterRestore) {
  const backup = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const version = backup.prepare("PRAGMA user_version").get().user_version;
    if (version !== SCHEMA_VERSION) throw new Error(`Backup schema version ${version} is not compatible with this app.`);
    if (backup.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("The selected backup failed its SQLite integrity check.");
    for (const table of COPY_TABLES) {
      if (!backup.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table.name)) {
        throw new Error(`The selected backup is missing the ${table.name} table.`);
      }
    }
  } finally {
    backup.close();
  }

  db.prepare("ATTACH DATABASE ? AS restore_source").run(backupPath);
  try {
    transaction(db, () => {
      db.exec("DELETE FROM SalaryPayments; DELETE FROM DailySalaryRecords; DELETE FROM Attendance; DELETE FROM Staff; DELETE FROM AuditLogs;");
      for (const table of COPY_TABLES) {
        const columns = table.columns.map((column) => `"${column}"`).join(", ");
        db.exec(`INSERT INTO "${table.name}" (${columns}) SELECT ${columns} FROM restore_source."${table.name}"`);
      }
      afterRestore?.();
    });
  } finally {
    db.exec("DETACH DATABASE restore_source");
  }
}

