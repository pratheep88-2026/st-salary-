import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import express from "express";
import cookieSession from "cookie-session";
import compression from "compression";
import {
  DATABASE_PATH,
  createDatabaseBackup,
  getSessionSecret,
  listDatabaseBackups,
  openDatabase,
  restoreBusinessData,
  transaction,
} from "./database.js";
import {
  dailyRecordBalances,
  fromPaise,
  getDailyEntries,
  getDashboard,
  getPaymentRows,
  getPendingRecords,
  isDateKey,
  todayKey,
  toPaise,
} from "./data.js";
import { createXlsxBuffer } from "./xlsx.js";

const app = express();
const port = Number(process.env.PORT) || 4000;
const testDatabasePath = process.env.NODE_ENV === "test" ? process.env.SALARY_DATABASE_PATH : "";
if (process.env.NODE_ENV === "test" && !testDatabasePath) {
  throw new Error("SALARY_DATABASE_PATH must point to a temporary database when loading the server in test mode.");
}
const activeDatabasePath = testDatabasePath || DATABASE_PATH;
const backupDirectory = testDatabasePath
  ? path.join(path.dirname(testDatabasePath), "backups")
  : String.raw`D:\ST_GOLD_COVERING\backups`;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const loginWindowMs = 15 * 60 * 1000;
const loginFailureLimit = 8;
const loginFailures = new Map();
let db = null;
let dbError = "";
let cookieKeys = [crypto.randomBytes(48).toString("base64url")];
let backupTimer;

try {
  db = openDatabase(activeDatabasePath);
  cookieKeys = [getSessionSecret(db)];
  console.info(`Local salary database ready at ${activeDatabasePath}`);
} catch (error) {
  dbError = error.message;
  console.error(`Local salary database unavailable: ${dbError}`);
}

app.set("trust proxy", false);
app.use(compression());
app.use(express.json({ limit: "100kb" }));
app.use(cookieSession({
  name: "stgold.local",
  keys: cookieKeys,
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  maxAge: 12 * 60 * 60 * 1000,
}));
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
  });
  next();
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getDb() {
  if (!db) throw new HttpError(503, dbError || `The required SQLite database at ${activeDatabasePath} is unavailable. No alternate storage was used.`);
  if (testDatabasePath) {
    if (!fs.existsSync(activeDatabasePath)) throw new HttpError(503, `The temporary test database at ${activeDatabasePath} is unavailable.`);
  } else if (process.platform !== "win32" || !fs.existsSync("D:\\") || !fs.existsSync(activeDatabasePath)) {
    throw new HttpError(503, `The D: drive or ${activeDatabasePath} is unavailable. Reconnect D: and restart the app. No data was redirected elsewhere.`);
  }
  return db;
}

function bodyObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "The request body must be a JSON object.");
  }
  return value;
}

function requiredText(value, label, maxLength = 500) {
  const text = String(value ?? "").trim();
  if (!text || text.length > maxLength) throw new HttpError(400, `${label} is required and must be ${maxLength} characters or fewer.`);
  return text;
}

function addAudit(database, adminId, action, entityType, entityId, details = {}) {
  database.prepare(`
    INSERT INTO AuditLogs (id, admin_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    adminId,
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    new Date().toISOString(),
  );
}

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function passwordMatches(password, admin) {
  if (/^\$2[aby]\$\d\d\$/.test(admin.password_hash)) {
    return bcrypt.compare(password, admin.password_hash);
  }
  if (!admin.password_salt) return false;
  const expected = Buffer.from(admin.password_hash, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(admin.password_salt, "hex"), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function requirePassword(value) {
  const password = String(value ?? "");
  if (password.length < 12 || password.length > 200) {
    throw new HttpError(400, "Administrator password must be between 12 and 200 characters.");
  }
  return password;
}

function validateEmail(value) {
  const email = requiredText(value, "Email address", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  return email;
}

async function verifyAdministrator(database, password) {
  const admin = database.prepare("SELECT * FROM AdminUsers WHERE id = 1").get();
  if (!admin || !await passwordMatches(password, admin)) {
    throw new HttpError(401, "Administrator password is incorrect.");
  }
  return admin;
}

function formatStaff(row) {
  return {
    id: row.id,
    staffId: row.staff_code,
    name: row.name,
    phone: row.phone,
    dailySalary: fromPaise(row.daily_salary_paise),
    joiningDate: row.joining_date,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deactivatedDate: row.deactivated_date || "",
  };
}

function appendAuditDetails(row) {
  let details = {};
  try { details = JSON.parse(row.details || "{}"); } catch (error) {
    console.error(`Could not parse audit detail ${row.id}:`, error.message);
  }
  return {
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details,
    adminName: row.username,
    createdAt: row.created_at,
  };
}

function validateStaff(body) {
  const input = bodyObject(body);
  const name = requiredText(input.name, "Staff name", 100);
  const phone = String(input.phone ?? "").trim();
  const joiningDate = String(input.joiningDate || "");
  const dailySalaryPaise = toPaise(input.dailySalary);
  if (phone.length > 30) throw new HttpError(400, "Phone number must be 30 characters or fewer.");
  if (!dailySalaryPaise) throw new HttpError(400, "Enter a daily salary greater than ₹0.00.");
  if (!isDateKey(joiningDate)) throw new HttpError(400, "Enter a valid joining date.");
  return { name, phone, joiningDate, dailySalaryPaise };
}

function validateWorkDate(value) {
  const workingDate = String(value || "");
  const today = todayKey();
  if (!isDateKey(workingDate) || workingDate > today) {
    throw new HttpError(400, "Working date must be a valid date no later than today.");
  }
  return workingDate;
}

function getBalanceForRecord(database, recordId) {
  const record = dailyRecordBalances(database).find((row) => row.record_id === recordId);
  return record || null;
}

function getPaymentDetails(database, paymentId) {
  return getPaymentRows(database, { id: paymentId, limit: 1 })[0] || null;
}

function createBackup(database, adminId, action = "backup_created") {
  const backup = createDatabaseBackup(database, backupDirectory);
  transaction(database, () => {
    addAudit(database, adminId, action, "database_backup", backup.fileName, { backupDirectory, size: backup.size });
  });
  return backup;
}

function ensureAutomaticBackup() {
  if (!db) return;
  const adminConfigured = db.prepare("SELECT 1 FROM AdminUsers WHERE id = 1").get();
  if (!adminConfigured) return;
  const latest = listDatabaseBackups(backupDirectory)[0];
  if (latest && Date.now() - Date.parse(latest.createdAt) < 24 * 60 * 60 * 1000) return;
  try {
    createBackup(db, 1, "automatic_backup_created");
    console.info("Automatic local salary database backup created.");
  } catch (error) {
    console.error("Automatic local database backup failed:", error.message);
  }
}

if (db) {
  ensureAutomaticBackup();
  backupTimer = setInterval(ensureAutomaticBackup, 24 * 60 * 60 * 1000);
  backupTimer.unref?.();
}

function requireAdmin(req, res, next) {
  try {
    const database = getDb();
    const adminId = Number(req.session?.adminId);
    if (adminId !== 1 || !database.prepare("SELECT 1 FROM AdminUsers WHERE id = ?").get(adminId)) {
      return res.status(401).json({ error: "Sign in with the local administrator account." });
    }
    req.adminId = adminId;
    req.database = database;
    next();
  } catch (error) {
    next(error);
  }
}

app.get("/api/health", (req, res) => {
  if (!db) return res.status(503).json({ databaseAvailable: false, databasePath: activeDatabasePath, error: dbError });
  try {
    getDb().prepare("SELECT 1").get();
    res.json({ databaseAvailable: true, databasePath: activeDatabasePath });
  } catch (error) {
    res.status(503).json({ databaseAvailable: false, databasePath: activeDatabasePath, error: error.message });
  }
});

app.get("/api/auth/status", (req, res) => {
  if (!db) {
    return res.status(503).json({ databaseAvailable: false, databasePath: activeDatabasePath, error: dbError, adminConfigured: false, authenticated: false });
  }
  try {
    getDb();
    const admin = db.prepare("SELECT username, email FROM AdminUsers WHERE id = 1").get();
    const adminConfigured = Boolean(admin);
    res.json({
      databaseAvailable: true,
      databasePath: activeDatabasePath,
      adminConfigured,
      emailConfigured: Boolean(admin?.email),
      authenticated: adminConfigured && Number(req.session?.adminId) === 1,
      adminName: req.session?.adminName || admin?.username || "",
    });
  } catch (error) {
    res.status(503).json({ databaseAvailable: false, databasePath: activeDatabasePath, error: error.message, adminConfigured: false, authenticated: false });
  }
});

app.post("/api/auth/setup", async (req, res, next) => {
  try {
    const database = getDb();
    const body = bodyObject(req.body);
    const name = requiredText(body.name, "Administrator name", 100);
    const email = validateEmail(body.email);
    const password = requirePassword(body.password);
    if (password !== body.confirmPassword) throw new HttpError(400, "Passwords do not match.");
    if (database.prepare("SELECT 1 FROM AdminUsers WHERE id = 1").get()) {
      throw new HttpError(409, "Administrator setup is already complete. Sign in instead.");
    }
    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    transaction(database, () => {
      if (database.prepare("SELECT 1 FROM AdminUsers WHERE id = 1").get()) {
        throw new HttpError(409, "Administrator setup is already complete. Sign in instead.");
      }
      database.prepare(`
        INSERT INTO AdminUsers (id, username, email, password_salt, password_hash, created_at, updated_at)
        VALUES (1, ?, ?, '', ?, ?, ?)
      `).run(name, email, passwordHash, now, now);
      addAudit(database, 1, "admin_setup", "administrator", "1", { action: "first local administrator created" });
    });
    ensureAutomaticBackup();
    res.status(201).json({ adminConfigured: true, authenticated: false });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const database = getDb();
    const body = bodyObject(req.body);
    const password = String(body.password || "");
    const now = Date.now();
    const key = req.ip || "local";
    const attempts = loginFailures.get(key);
    if (attempts && attempts.expiresAt > now && attempts.count >= loginFailureLimit) {
      throw new HttpError(429, "Too many sign-in attempts. Wait 15 minutes and try again.");
    }
    const admin = database.prepare("SELECT * FROM AdminUsers WHERE id = 1").get();
    if (!admin) throw new HttpError(409, "Create the local administrator password first.");
    const email = String(body.email || "").trim().toLowerCase();
    const emailMatches = admin.email ? email === admin.email.toLowerCase() : !email;
    if (!emailMatches || !await passwordMatches(password, admin)) {
      const current = attempts && attempts.expiresAt > now ? attempts : { count: 0, expiresAt: now + loginWindowMs };
      current.count += 1;
      loginFailures.set(key, current);
      throw new HttpError(401, "Administrator password is incorrect.");
    }
    loginFailures.delete(key);
    if (!/^\$2[aby]\$\d\d\$/.test(admin.password_hash)) {
      const passwordHash = await hashPassword(password);
      database.prepare("UPDATE AdminUsers SET password_salt = '', password_hash = ?, updated_at = ? WHERE id = 1")
        .run(passwordHash, new Date().toISOString());
    }
    req.session = { adminId: 1, adminName: admin.username };
    res.json({ authenticated: true, adminName: admin.username });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", (req, res) => {
  req.session = null;
  res.clearCookie("stgold.local", { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production" });
  res.json({ ok: true });
});

app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/auth/")) return next();
  return requireAdmin(req, res, next);
});

app.get("/api/bootstrap", (req, res) => {
  const database = req.database;
  const staff = database.prepare("SELECT * FROM Staff ORDER BY status, name COLLATE NOCASE").all().map(formatStaff);
  const stats = getDashboard(database);
  const pending = getPendingRecords(database, stats.today);
  const recentEntries = database.prepare("SELECT DISTINCT working_date FROM Attendance ORDER BY working_date DESC LIMIT 7").all();
  const dailySummaries = recentEntries.map(({ working_date }) => ({
    date: working_date,
    entries: getDailyEntries(database, working_date),
  }));
  const recentPayments = getPaymentRows(database, { limit: 12 });
  res.json({ adminName: req.session.adminName || "Administrator", staff, stats, pending, dailySummaries, recentPayments });
});

app.get("/api/staff/:id", (req, res, next) => {
  try {
    const staff = req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(req.params.id);
    if (!staff) throw new HttpError(404, "Staff member not found.");
    const records = dailyRecordBalances(req.database)
      .filter((record) => record.staff_id === staff.id)
      .map((record) => ({
        recordId: record.record_id,
        attendanceId: record.attendance_id,
        workingDate: record.working_date,
        salaryAmount: fromPaise(record.salary_paise),
        paidAmount: fromPaise(record.paid_paise),
        remainingAmount: fromPaise(Math.max(0, record.salary_paise - record.paid_paise)),
        status: record.voided ? "corrected" : record.paid_paise >= record.salary_paise ? "paid" : record.paid_paise ? "partial" : "pending",
        voided: Boolean(record.voided),
      }))
      .sort((a, b) => b.workingDate.localeCompare(a.workingDate));
    const payments = getPaymentRows(req.database, { search: staff.staff_code, limit: 10000 }).filter((payment) => payment.staffId === staff.id);
    res.json({ staff: formatStaff(staff), records, payments });
  } catch (error) {
    next(error);
  }
});

app.post("/api/staff", (req, res, next) => {
  try {
    const input = validateStaff(req.body);
    const staff = transaction(req.database, () => {
      const serial = req.database.prepare(`
        SELECT COALESCE(MAX(CAST(substr(staff_code, 4) AS INTEGER)), 0) + 1 AS next_id FROM Staff
      `).get().next_id;
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const staffCode = `ST-${String(serial).padStart(4, "0")}`;
      req.database.prepare(`
        INSERT INTO Staff (id, staff_code, name, phone, daily_salary_paise, joining_date, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(id, staffCode, input.name, input.phone, input.dailySalaryPaise, input.joiningDate, now, now);
      addAudit(req.database, req.adminId, "staff_created", "staff", id, { staffCode, name: input.name });
      return formatStaff(req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(id));
    });
    res.status(201).json({ staff });
  } catch (error) {
    next(error);
  }
});

app.put("/api/staff/:id", (req, res, next) => {
  try {
    const input = validateStaff(req.body);
    const staff = transaction(req.database, () => {
      const current = req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(req.params.id);
      if (!current) throw new HttpError(404, "Staff member not found.");
      req.database.prepare(`
        UPDATE Staff SET name = ?, phone = ?, daily_salary_paise = ?, joining_date = ?, updated_at = ?
        WHERE id = ?
      `).run(input.name, input.phone, input.dailySalaryPaise, input.joiningDate, new Date().toISOString(), req.params.id);
      addAudit(req.database, req.adminId, "staff_updated", "staff", req.params.id, {
        before: formatStaff(current),
        after: { ...input, dailySalary: fromPaise(input.dailySalaryPaise) },
      });
      return formatStaff(req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(req.params.id));
    });
    res.json({ staff });
  } catch (error) {
    next(error);
  }
});

app.post("/api/staff/:id/deactivate", (req, res, next) => {
  try {
    const staff = transaction(req.database, () => {
      const current = req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(req.params.id);
      if (!current) throw new HttpError(404, "Staff member not found.");
      if (current.status === "inactive") return formatStaff(current);
      const date = todayKey();
      req.database.prepare(`
        UPDATE Staff SET status = 'inactive', deactivated_date = ?, updated_at = ? WHERE id = ?
      `).run(date, new Date().toISOString(), req.params.id);
      addAudit(req.database, req.adminId, "staff_deactivated", "staff", req.params.id, { staffCode: current.staff_code, effectiveDate: date });
      return formatStaff(req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(req.params.id));
    });
    res.json({ staff });
  } catch (error) {
    next(error);
  }
});

app.get("/api/daily-entries", (req, res, next) => {
  try {
    const date = req.query.date ? String(req.query.date) : todayKey();
    if (!isDateKey(date)) throw new HttpError(400, "Choose a valid working date.");
    res.json({ date, entries: getDailyEntries(req.database, date) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/daily-entries", (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    const staffId = requiredText(body.staffId, "Staff member ID", 80);
    const workingDate = validateWorkDate(body.workingDate);
    const workCompleted = body.workCompleted === true;
    const salaryPaise = workCompleted ? toPaise(body.salaryAmount) : null;
    const notes = String(body.notes || "").trim().slice(0, 500);
    if (workCompleted && !salaryPaise) throw new HttpError(400, "Enter a daily salary greater than ₹0.00 for completed work.");
    const attendanceId = crypto.randomUUID();

    transaction(req.database, () => {
      const staff = req.database.prepare("SELECT * FROM Staff WHERE id = ?").get(staffId);
      if (!staff) throw new HttpError(404, "Staff member not found.");
      if (workingDate < staff.joining_date) throw new HttpError(400, "Working date cannot be before the staff member's joining date.");
      if (staff.status !== "active" && (!staff.deactivated_date || workingDate > staff.deactivated_date)) {
        throw new HttpError(400, "Inactive staff cannot receive new attendance after their deactivation date.");
      }
      const existing = req.database.prepare("SELECT id FROM Attendance WHERE staff_id = ? AND working_date = ?").get(staffId, workingDate);
      if (existing) throw new HttpError(409, "Attendance already exists for this staff member and date. Use the authorized Correct action to change it.");
      const now = new Date().toISOString();
      req.database.prepare(`
        INSERT INTO Attendance (id, staff_id, working_date, status, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(attendanceId, staffId, workingDate, workCompleted ? "worked" : "absent", notes, req.adminId, now, now);
      if (workCompleted) {
        req.database.prepare(`
          INSERT INTO DailySalaryRecords (id, staff_id, attendance_id, working_date, salary_paise, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), staffId, attendanceId, workingDate, salaryPaise, notes, now, now);
      }
      addAudit(req.database, req.adminId, "daily_entry_created", "attendance", attendanceId, {
        staffCode: staff.staff_code,
        workingDate,
        attendance: workCompleted ? "worked" : "absent",
        salaryAmount: workCompleted ? fromPaise(salaryPaise) : 0,
      });
    });
    res.status(201).json({ entries: getDailyEntries(req.database, workingDate) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/attendance/:id/correct", async (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    const admin = await verifyAdministrator(req.database, body.adminPassword);
    const reason = requiredText(body.reason, "Correction reason", 500);
    const attendance = req.database.prepare(`
      SELECT a.*, s.staff_code, s.name
      FROM Attendance a JOIN Staff s ON s.id = a.staff_id
      WHERE a.id = ?
    `).get(req.params.id);
    if (!attendance) throw new HttpError(404, "Daily attendance record not found.");
    const workCompleted = body.workCompleted === true;
    const salaryPaise = workCompleted ? toPaise(body.salaryAmount) : null;
    if (workCompleted && !salaryPaise) throw new HttpError(400, "Enter the corrected daily salary.");
    const oldRecord = req.database.prepare("SELECT * FROM DailySalaryRecords WHERE attendance_id = ?").get(attendance.id);
    const paidPaise = oldRecord ? req.database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS paid FROM SalaryPayments
      WHERE salary_record_id = ? AND status = 'posted'
    `).get(oldRecord.id).paid : 0;
    if (!workCompleted && paidPaise > 0) {
      throw new HttpError(409, "Reverse posted payments with the authorized reversal action before correcting this day to absent.");
    }
    if (workCompleted && oldRecord && salaryPaise < paidPaise) {
      throw new HttpError(409, "Corrected salary cannot be lower than posted payments. Reverse the excess payment first.");
    }

    transaction(req.database, () => {
      const now = new Date().toISOString();
      req.database.prepare("UPDATE Attendance SET status = ?, notes = ?, updated_at = ? WHERE id = ?")
        .run(workCompleted ? "worked" : "absent", reason, now, attendance.id);
      if (oldRecord) {
        req.database.prepare(`
          UPDATE DailySalaryRecords SET salary_paise = ?, notes = ?, voided = ?, updated_at = ? WHERE id = ?
        `).run(workCompleted ? salaryPaise : oldRecord.salary_paise, reason, workCompleted ? 0 : 1, now, oldRecord.id);
      } else if (workCompleted) {
        req.database.prepare(`
          INSERT INTO DailySalaryRecords (id, staff_id, attendance_id, working_date, salary_paise, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), attendance.staff_id, attendance.id, attendance.working_date, salaryPaise, reason, now, now);
      }
      addAudit(req.database, admin.id, "daily_entry_corrected", "attendance", attendance.id, {
        reason,
        staffCode: attendance.staff_code,
        workingDate: attendance.working_date,
        before: { attendance: attendance.status, salaryPaise: oldRecord?.salary_paise ?? null, voided: oldRecord?.voided ?? false },
        after: { attendance: workCompleted ? "worked" : "absent", salaryPaise: workCompleted ? salaryPaise : null, voided: !workCompleted },
      });
    });
    res.json({ entries: getDailyEntries(req.database, attendance.working_date) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/pending", (req, res) => {
  const from = req.query.from ? String(req.query.from) : "";
  const to = req.query.to ? String(req.query.to) : "";
  if (from && !isDateKey(from)) throw new HttpError(400, "Choose a valid start date.");
  if (to && !isDateKey(to)) throw new HttpError(400, "Choose a valid end date.");
  res.json({ pending: getPendingRecords(req.database, todayKey(), { search: req.query.search, from, to }) });
});

app.post("/api/payments", (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    const requestId = requiredText(body.requestId, "Payment request ID", 80);
    if (!/^[\w-]{16,80}$/.test(requestId)) throw new HttpError(400, "Payment request ID is invalid.");
    const duplicate = req.database.prepare("SELECT id FROM SalaryPayments WHERE request_id = ?").get(requestId);
    if (duplicate) return res.json({ payment: getPaymentDetails(req.database, duplicate.id), duplicate: true });

    const recordId = requiredText(body.salaryRecordId, "Daily salary record ID", 80);
    const amountPaise = toPaise(body.amount);
    const method = String(body.method || "").toUpperCase();
    const paymentDate = String(body.paymentDate || "");
    const transactionId = String(body.gpayTransactionId || "").trim().slice(0, 100);
    const notes = String(body.notes || "").trim().slice(0, 500);
    if (!amountPaise) throw new HttpError(400, "Enter a payment amount greater than ₹0.00.");
    if (!["CASH", "GPAY"].includes(method)) throw new HttpError(400, "Choose CASH or GPAY.");
    if (!isDateKey(paymentDate) || paymentDate > todayKey()) throw new HttpError(400, "Payment date must be valid and cannot be in the future.");
    if (method !== "GPAY" && transactionId) throw new HttpError(400, "A transaction ID can only be used for a GPAY payment.");

    const result = transaction(req.database, () => {
      const record = req.database.prepare(`
        SELECT r.*, s.name AS staff_name, s.staff_code
        FROM DailySalaryRecords r JOIN Staff s ON s.id = r.staff_id
        WHERE r.id = ?
      `).get(recordId);
      if (!record || record.voided) throw new HttpError(404, "This daily salary record is no longer payable.");
      if (paymentDate < record.working_date) throw new HttpError(400, "Payment date cannot be before the salary's working date.");
      const paidPaise = req.database.prepare(`
        SELECT COALESCE(SUM(amount_paise), 0) AS paid FROM SalaryPayments
        WHERE salary_record_id = ? AND status = 'posted'
      `).get(recordId).paid;
      const remainingPaise = record.salary_paise - paidPaise;
      if (amountPaise > remainingPaise) {
        throw new HttpError(400, `Payment exceeds the remaining balance of ₹${fromPaise(Math.max(0, remainingPaise)).toFixed(2)}.`);
      }
      if (method === "GPAY" && transactionId && req.database.prepare(`
        SELECT 1 FROM SalaryPayments WHERE method = 'GPAY' AND gpay_transaction_id = ?
      `).get(transactionId)) {
        throw new HttpError(409, "That GPAY transaction ID has already been recorded.");
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      req.database.prepare(`
        INSERT INTO SalaryPayments (
          id, request_id, staff_id, salary_record_id, amount_paise, method, payment_date,
          gpay_transaction_id, notes, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, requestId, record.staff_id, record.id, amountPaise, method, paymentDate, transactionId, notes, req.adminId, now);
      addAudit(req.database, req.adminId, "salary_payment_recorded", "salary_payment", id, {
        staffCode: record.staff_code,
        workingDate: record.working_date,
        paymentDate,
        amount: fromPaise(amountPaise),
        method,
      });
      return id;
    });
    res.status(201).json({ payment: getPaymentDetails(req.database, result), duplicate: false });
  } catch (error) {
    next(error);
  }
});

app.post("/api/payments/:id/reverse", async (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    const admin = await verifyAdministrator(req.database, body.adminPassword);
    const reason = requiredText(body.reason, "Reversal reason", 500);
    const payment = req.database.prepare("SELECT * FROM SalaryPayments WHERE id = ?").get(req.params.id);
    if (!payment) throw new HttpError(404, "Payment not found.");
    if (payment.status === "reversed") throw new HttpError(409, "This payment has already been reversed.");
    transaction(req.database, () => {
      const reversedAt = new Date().toISOString();
      req.database.prepare(`
        UPDATE SalaryPayments
        SET status = 'reversed', reversed_at = ?, reversal_reason = ?, reversed_by = ?
        WHERE id = ? AND status = 'posted'
      `).run(reversedAt, reason, admin.id, payment.id);
      addAudit(req.database, admin.id, "salary_payment_reversed", "salary_payment", payment.id, {
        reason,
        amount: fromPaise(payment.amount_paise),
        paymentDate: payment.payment_date,
      });
    });
    res.json({ payment: getPaymentDetails(req.database, payment.id) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/payments/today", (req, res) => {
  const today = todayKey();
  res.json({ date: today, payments: getPaymentRows(req.database, { from: today, to: today, limit: 50000 }) });
});

app.get("/api/history", (req, res, next) => {
  try {
    const filters = {
      search: String(req.query.search || ""),
      from: String(req.query.from || ""),
      to: String(req.query.to || ""),
      method: String(req.query.method || "").toUpperCase(),
      status: String(req.query.status || ""),
      limit: req.query.limit,
    };
    if (filters.from && !isDateKey(filters.from)) throw new HttpError(400, "Choose a valid start date.");
    if (filters.to && !isDateKey(filters.to)) throw new HttpError(400, "Choose a valid end date.");
    if (filters.method && !["CASH", "GPAY"].includes(filters.method)) throw new HttpError(400, "Payment method filter is invalid.");
    res.json({ payments: getPaymentRows(req.database, filters) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/audit", (req, res) => {
  const logs = req.database.prepare(`
    SELECT a.*, u.username
    FROM AuditLogs a JOIN AdminUsers u ON u.id = a.admin_id
    ORDER BY a.created_at DESC
    LIMIT 1000
  `).all().map(appendAuditDetails);
  res.json({ audit: logs });
});

app.get("/api/reports/daily", (req, res, next) => {
  try {
    const date = String(req.query.date || todayKey());
    if (!isDateKey(date)) throw new HttpError(400, "Choose a valid report date.");
    res.json({
      date,
      entries: getDailyEntries(req.database, date),
      payments: getPaymentRows(req.database, { from: date, to: date, limit: 50000 }),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/reports/yearly", (req, res, next) => {
  try {
    const year = String(req.query.year || todayKey().slice(0, 4));
    if (!/^\d{4}$/.test(year)) throw new HttpError(400, "Choose a valid report year.");
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const payments = getPaymentRows(req.database, { from, to, limit: 50000 });
    const balances = dailyRecordBalances(req.database).filter((record) => record.working_date >= from && record.working_date <= to);
    const paidTotal = req.database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS total_paise
      FROM SalaryPayments
      WHERE status = 'posted' AND payment_date BETWEEN ? AND ?
    `).get(from, to).total_paise;
    res.json({
      year,
      payments,
      salaryPayable: fromPaise(balances.filter((record) => !record.voided).reduce((sum, record) => sum + record.salary_paise, 0)),
      salaryPending: fromPaise(balances.filter((record) => !record.voided).reduce((sum, record) => sum + Math.max(0, record.salary_paise - record.paid_paise), 0)),
      totalPaid: fromPaise(paidTotal),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/reports/excel", (req, res, next) => {
  try {
    let from = String(req.query.from || "");
    let to = String(req.query.to || "");
    if (req.query.year) {
      const year = String(req.query.year);
      if (!/^\d{4}$/.test(year)) throw new HttpError(400, "Choose a valid report year.");
      from ||= `${year}-01-01`;
      to ||= `${year}-12-31`;
    }
    if (from && !isDateKey(from)) throw new HttpError(400, "Choose a valid start date.");
    if (to && !isDateKey(to)) throw new HttpError(400, "Choose a valid end date.");
    const method = String(req.query.method || "").toUpperCase();
    const status = String(req.query.status || "");
    if (method && !["CASH", "GPAY"].includes(method)) throw new HttpError(400, "Payment method filter is invalid.");
    if (status && !["posted", "reversed"].includes(status)) throw new HttpError(400, "Payment status filter is invalid.");
    const payments = getPaymentRows(req.database, {
      search: req.query.search,
      from,
      to,
      method,
      status,
      limit: 50000,
    });
    const bytes = createXlsxBuffer([{
      name: "Daily Salary Payments",
      rows: [
        ["Staff ID", "Staff name", "Working date", "Payment date", "Payment time", "Daily salary (INR)", "Amount paid (INR)", "Method", "Payment status", "GPAY transaction ID", "Notes"],
        ...payments.map((payment) => [
          payment.staffCode,
          payment.staffName,
          payment.workingDate,
          payment.paymentDate,
          new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(payment.paidAt)),
          payment.salaryAmount,
          payment.amount,
          payment.method,
          payment.status,
          payment.gpayTransactionId,
          payment.notes,
        ]),
      ],
    }]);
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="ST_GOLD_COVERING_Daily_Salary_Report.xlsx"',
    });
    res.send(bytes);
  } catch (error) {
    next(error);
  }
});

app.get("/api/backups", (req, res) => {
  res.json({ backups: listDatabaseBackups(backupDirectory) });
});

app.post("/api/backups", (req, res, next) => {
  try {
    const result = createBackup(req.database, req.adminId, "manual_backup_created");
    res.status(201).json({ backup: result });
  } catch (error) {
    next(error);
  }
});

app.post("/api/backups/restore", async (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    const admin = await verifyAdministrator(req.database, body.adminPassword);
    const fileName = requiredText(body.fileName, "Backup file name", 150);
    if (body.confirmation !== "RESTORE") throw new HttpError(400, "Type RESTORE to confirm database restoration.");
    if (path.basename(fileName) !== fileName || !/^salary-backup-[\dTZ-]+\.db$/.test(fileName)) {
      throw new HttpError(400, "Backup file name is invalid.");
    }
    const backupPath = path.join(backupDirectory, fileName);
    if (!fs.existsSync(backupPath)) throw new HttpError(404, "The selected backup does not exist on D:.");
    const safetyBackup = createBackup(req.database, admin.id, "pre_restore_backup_created");
    restoreBusinessData(req.database, backupPath, () => {
      addAudit(req.database, admin.id, "database_restored", "database_backup", fileName, {
        restoredBackup: fileName,
        safetyBackup: safetyBackup.fileName,
      });
    });
    res.json({ ok: true, restoredBackup: fileName, safetyBackup: safetyBackup.fileName });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/change-password", async (req, res, next) => {
  try {
    const body = bodyObject(req.body);
    await verifyAdministrator(req.database, body.currentPassword);
    const password = requirePassword(body.newPassword);
    if (password !== body.confirmPassword) throw new HttpError(400, "New passwords do not match.");
    const passwordHash = await hashPassword(password);
    transaction(req.database, () => {
      req.database.prepare(`
        UPDATE AdminUsers SET password_salt = '', password_hash = ?, updated_at = ? WHERE id = 1
      `).run(passwordHash, new Date().toISOString());
      addAudit(req.database, req.adminId, "admin_password_changed", "administrator", "1");
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(projectRoot, "dist")));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    return res.sendFile(path.join(projectRoot, "dist", "index.html"));
  });
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status || (String(error.code || "").startsWith("SQLITE_IOERR") ? 503 : 500);
  if (status >= 500) console.error("Request failed:", error.message);
  const message = status === 503 && error.status !== 503
    ? `The D: drive database is unavailable at ${activeDatabasePath}. Confirm the drive is connected and writable. No alternate storage was used.`
    : status === 500
      ? "The local salary database operation failed. No data was saved to another location."
      : error.message;
  res.status(status).json({ error: message });
});

export { app };

export function closeTestDatabase() {
  if (backupTimer) clearInterval(backupTimer);
  if (db) {
    db.close();
    db = null;
  }
}

if (!testDatabasePath) {
  app.listen(port, "127.0.0.1", () => {
    console.info(`ST GOLD COVERING daily salary app listening on http://localhost:${port}`);
  });
}

