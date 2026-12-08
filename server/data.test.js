import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, transaction } from "./database.js";
import { getDailyEntries, getDashboard, getPendingRecords, isDateKey, toPaise } from "./data.js";

const now = new Date("2026-12-09T05:30:00.000Z");

function createDb() {
  const db = openDatabase(":memory:");
  db.prepare(`
    INSERT INTO AdminUsers (id, username, password_salt, password_hash, created_at, updated_at)
    VALUES (1, 'Administrator', 'salt', 'hash', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
  `).run();
  return db;
}

function addStaff(db, id = "staff-ravi", name = "Ravi", salaryPaise = 70000) {
  db.prepare(`
    INSERT INTO Staff (id, staff_code, name, daily_salary_paise, joining_date, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, '2026-01-01', 'active', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
  `).run(id, `ST-${id === "staff-ravi" ? "0001" : "0002"}`, name, salaryPaise);
}

function addWork(db, staffId, date, salaryPaise = 70000, status = "worked") {
  const attendanceId = `${staffId}-attendance-${date}`;
  const recordId = `${staffId}-salary-${date}`;
  transaction(db, () => {
    db.prepare(`
      INSERT INTO Attendance (id, staff_id, working_date, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(attendanceId, staffId, date, status, `${date}T04:00:00.000Z`, `${date}T04:00:00.000Z`);
    if (status === "worked") {
      db.prepare(`
        INSERT INTO DailySalaryRecords (id, staff_id, attendance_id, working_date, salary_paise, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(recordId, staffId, attendanceId, date, salaryPaise, `${date}T04:00:00.000Z`, `${date}T04:00:00.000Z`);
    }
  });
  return { attendanceId, recordId: status === "worked" ? recordId : null };
}

function addPayment(db, { id, recordId, staffId = "staff-ravi", amountPaise, paymentDate, method = "CASH" }) {
  db.prepare(`
    INSERT INTO SalaryPayments (id, request_id, staff_id, salary_record_id, amount_paise, method, payment_date, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, `request-${id}-unique`, staffId, recordId, amountPaise, method, paymentDate, `${paymentDate}T06:00:00.000Z`);
}

test("keeps an unpaid workday pending when the next day's salary is paid", () => {
  const db = createDb();
  addStaff(db);
  const previous = addWork(db, "staff-ravi", "2026-12-08");
  const current = addWork(db, "staff-ravi", "2026-12-09");
  addPayment(db, { id: "payment-today", recordId: current.recordId, amountPaise: 70000, paymentDate: "2026-12-09", method: "GPAY" });

  const stats = getDashboard(db, now);
  const pending = getPendingRecords(db, stats.today);
  assert.equal(stats.todayPayable, 700);
  assert.equal(stats.todaySalaryPaid, 700);
  assert.equal(stats.todayPayments, 700);
  assert.equal(stats.staffPaidToday, 1);
  assert.equal(stats.gpayToday, 700);
  assert.equal(stats.previousPending, 700);
  assert.equal(stats.totalPending, 700);
  assert.equal(stats.todayRemaining, 0);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].recordId, previous.recordId);
  assert.equal(pending[0].daysPending, 1);
  db.close();
});

test("tracks multiple unpaid workdays and partial payments independently", () => {
  const db = createDb();
  addStaff(db);
  const dayOne = addWork(db, "staff-ravi", "2026-12-07");
  const dayTwo = addWork(db, "staff-ravi", "2026-12-08");
  const today = addWork(db, "staff-ravi", "2026-12-09");
  addPayment(db, { id: "payment-partial", recordId: dayOne.recordId, amountPaise: 30000, paymentDate: "2026-12-08" });
  addPayment(db, { id: "payment-older-today", recordId: dayTwo.recordId, amountPaise: 20000, paymentDate: "2026-12-09", method: "GPAY" });
  addPayment(db, { id: "payment-today", recordId: today.recordId, amountPaise: 70000, paymentDate: "2026-12-09", method: "CASH" });

  const pending = getPendingRecords(db, "2026-12-09");
  const stats = getDashboard(db, now);
  assert.equal(pending.length, 2);
  assert.deepEqual(pending.map((record) => record.remainingAmount), [400, 500]);
  assert.equal(stats.totalPending, 900);
  assert.equal(stats.previousPending, 900);
  assert.equal(stats.todayPayable, 700);
  assert.equal(stats.todayPayments, 900);
  assert.equal(stats.todaySalaryPaid, 700);
  assert.equal(stats.staffPaidToday, 1);
  assert.equal(stats.cashToday, 700);
  assert.equal(stats.gpayToday, 200);
  assert.equal(stats.todayRemaining, 0);
  assert.equal(getDailyEntries(db, "2026-12-08")[0].salaryRecordId, dayTwo.recordId);
  db.close();
});

test("a full settlement removes a balance but keeps every payment in history", () => {
  const db = createDb();
  addStaff(db);
  const work = addWork(db, "staff-ravi", "2026-12-08");
  addPayment(db, { id: "payment-first", recordId: work.recordId, amountPaise: 30000, paymentDate: "2026-12-08" });
  assert.equal(getPendingRecords(db, "2026-12-09")[0].remainingAmount, 400);
  addPayment(db, { id: "payment-final", recordId: work.recordId, amountPaise: 40000, paymentDate: "2026-12-09", method: "GPAY" });

  assert.equal(getPendingRecords(db, "2026-12-09").length, 0);
  assert.equal(getDashboard(db, now).todayPayments, 400);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM SalaryPayments").get().count, 2);
  db.close();
});

test("an absent attendance creates no salary payable or pending record", () => {
  const db = createDb();
  addStaff(db);
  addWork(db, "staff-ravi", "2026-12-09", 0, "absent");

  assert.equal(getDailyEntries(db, "2026-12-09")[0].status, "absent");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM DailySalaryRecords").get().count, 0);
  assert.equal(getDashboard(db, now).todayPayable, 0);
  assert.equal(getDashboard(db, now).totalPending, 0);
  db.close();
});

test("refuses a second daily salary entry for the same staff member and date", () => {
  const db = createDb();
  addStaff(db);
  addWork(db, "staff-ravi", "2026-12-09");

  assert.throws(() => addWork(db, "staff-ravi", "2026-12-09"));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM DailySalaryRecords").get().count, 1);
  db.close();
});

test("enforces valid dates and paise precision", () => {
  assert.equal(isDateKey("2026-12-08"), true);
  assert.equal(isDateKey("2026-02-30"), false);
  assert.equal(toPaise("700"), 70000);
  assert.equal(toPaise("0.50"), 50);
  assert.equal(toPaise("0.001"), null);
  assert.equal(toPaise("-10"), null);
});

