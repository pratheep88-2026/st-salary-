import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDatabaseBackup, listDatabaseBackups, openDatabase, restoreBusinessData } from "./database.js";

function seedAdministrator(db) {
  db.prepare(`
    INSERT INTO AdminUsers (id, username, password_salt, password_hash, created_at, updated_at)
    VALUES (1, 'Administrator', 'salt', 'hash', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  `).run();
}

function seedWorkedDay(db) {
  db.prepare(`
    INSERT INTO Staff (id, staff_code, name, daily_salary_paise, joining_date, status, created_at, updated_at)
    VALUES ('staff-1', 'ST-0001', 'Ravi', 70000, '2026-01-01', 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  `).run();
  db.prepare(`
    INSERT INTO Attendance (id, staff_id, working_date, status, created_by, created_at, updated_at)
    VALUES ('attendance-1', 'staff-1', '2026-01-02', 'worked', 1, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
  `).run();
  db.prepare(`
    INSERT INTO DailySalaryRecords (id, staff_id, attendance_id, working_date, salary_paise, created_at, updated_at)
    VALUES ('salary-1', 'staff-1', 'attendance-1', '2026-01-02', 70000, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
  `).run();
}

test("schema migration adds administrator email without deleting the existing account", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "st-gold-migration-"));
  const databasePath = path.join(directory, "salary.db");
  let legacyDatabase;
  let migratedDatabase;
  try {
    legacyDatabase = new DatabaseSync(databasePath);
    legacyDatabase.exec(`
      CREATE TABLE AdminUsers (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL UNIQUE,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO AdminUsers
      VALUES (1, 'Existing administrator', 'legacy-salt', 'legacy-hash', '2026-01-01', '2026-01-01');
      PRAGMA user_version = 1;
    `);
    legacyDatabase.close();
    legacyDatabase = null;

    migratedDatabase = openDatabase(databasePath);
    const admin = migratedDatabase.prepare("SELECT username, email, password_hash FROM AdminUsers WHERE id = 1").get();
    assert.equal(admin.username, "Existing administrator");
    assert.equal(admin.email, "");
    assert.equal(admin.password_hash, "legacy-hash");
    assert.equal(migratedDatabase.prepare("PRAGMA user_version").get().user_version, 2);
  } finally {
    if (legacyDatabase) legacyDatabase.close();
    if (migratedDatabase) migratedDatabase.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("database backups restore business data and retain it after reopening SQLite", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "st-gold-salary-"));
  const databasePath = path.join(directory, "salary.db");
  const backupDirectory = path.join(directory, "backups");
  let db;
  try {
    db = openDatabase(databasePath);
    seedAdministrator(db);
    seedWorkedDay(db);
    const backup = createDatabaseBackup(db, backupDirectory);
    assert.match(backup.fileName, /^salary-backup-[\dTZ-]+\.db$/);
    assert.equal(listDatabaseBackups(backupDirectory)[0].fileName, backup.fileName);

    db.prepare("UPDATE Staff SET name = 'Changed' WHERE id = 'staff-1'").run();
    restoreBusinessData(db, backup.path, () => {
      db.prepare(`
        INSERT INTO AuditLogs (id, admin_id, action, entity_type, entity_id, details, created_at)
        VALUES ('restore-audit', 1, 'database_restored', 'database_backup', ?, '{}', '2026-01-03T00:00:00.000Z')
      `).run(backup.fileName);
    });
    assert.equal(db.prepare("SELECT name FROM Staff WHERE id = 'staff-1'").get().name, "Ravi");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM DailySalaryRecords").get().count, 1);
    assert.equal(db.prepare("SELECT action FROM AuditLogs WHERE id = 'restore-audit'").get().action, "database_restored");
    db.close();
    db = openDatabase(databasePath);
    assert.equal(db.prepare("SELECT name FROM Staff WHERE id = 'staff-1'").get().name, "Ravi");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM Attendance").get().count, 1);
  } finally {
    if (db) db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("SQLite enforces staff-to-attendance and staff-to-payment relationships", () => {
  const db = openDatabase(":memory:");
  try {
    seedAdministrator(db);
    seedWorkedDay(db);
    db.prepare(`
      INSERT INTO Staff (id, staff_code, name, daily_salary_paise, joining_date, status, created_at, updated_at)
      VALUES ('staff-2', 'ST-0002', 'Meena', 80000, '2026-01-01', 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `).run();
    db.prepare(`
      INSERT INTO Attendance (id, staff_id, working_date, status, created_by, created_at, updated_at)
      VALUES ('attendance-2', 'staff-2', '2026-01-02', 'worked', 1, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
    `).run();

    assert.throws(() => db.prepare(`
      INSERT INTO DailySalaryRecords (id, staff_id, attendance_id, working_date, salary_paise, created_at, updated_at)
      VALUES ('salary-wrong-staff', 'staff-1', 'attendance-2', '2026-01-02', 70000, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
    `).run());
    assert.throws(() => db.prepare(`
      INSERT INTO SalaryPayments (id, request_id, staff_id, salary_record_id, amount_paise, method, payment_date, created_by, created_at)
      VALUES ('payment-wrong-staff', 'request-wrong-staff', 'staff-2', 'salary-1', 10000, 'CASH', '2026-01-02', 1, '2026-01-02T01:00:00.000Z')
    `).run());
  } finally {
    db.close();
  }
});
