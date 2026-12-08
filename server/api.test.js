import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import bcrypt from "bcryptjs";
import { todayKey } from "./data.js";

const originalNodeEnv = process.env.NODE_ENV;
const originalDatabasePath = process.env.SALARY_DATABASE_PATH;
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "st-gold-api-"));
process.env.NODE_ENV = "test";
process.env.SALARY_DATABASE_PATH = path.join(temporaryDirectory, "salary.db");
const { app, closeTestDatabase } = await import("./index.js");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const baseUrl = `http://127.0.0.1:${server.address().port}`;
let sessionCookie = "";
const testPassword = `Test-${crypto.randomBytes(24).toString("base64url")}`;

async function request(url, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(sessionCookie ? { Cookie: sessionCookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const setCookies = response.headers.getSetCookie?.() || [response.headers.get("set-cookie")].filter(Boolean);
  if (setCookies.length) sessionCookie = setCookies.map((value) => value.split(";")[0]).join("; ");
  return { response, payload: await response.json() };
}

test("Express salary workflow persists daily work, partial/full payments and exact dashboard totals", async () => {
  try {
    const status = await request("/api/auth/status");
    assert.equal(status.payload.databaseAvailable, true);
    assert.equal(status.payload.adminConfigured, false);

    const mismatchedSetup = await request("/api/auth/setup", {
      method: "POST",
      body: {
        name: "Test Administrator",
        email: "test.admin@example.com",
        password: testPassword,
        confirmPassword: `${testPassword}mismatch`,
      },
    });
    assert.equal(mismatchedSetup.response.status, 400);
    assert.equal((await request("/api/auth/status")).payload.adminConfigured, false);

    const setup = await request("/api/auth/setup", {
      method: "POST",
      body: {
        name: "Test Administrator",
        email: "test.admin@example.com",
        password: testPassword,
        confirmPassword: testPassword,
      },
    });
    assert.equal(setup.response.status, 201);
    assert.equal(setup.payload.adminConfigured, true);
    assert.equal(setup.payload.authenticated, false);
    assert.equal(sessionCookie, "");

    const storedDatabase = new DatabaseSync(process.env.SALARY_DATABASE_PATH, { readOnly: true });
    const storedAdmin = storedDatabase.prepare("SELECT username, email, password_salt, password_hash FROM AdminUsers WHERE id = 1").get();
    storedDatabase.close();
    assert.equal(storedAdmin.username, "Test Administrator");
    assert.equal(storedAdmin.email, "test.admin@example.com");
    assert.equal(storedAdmin.password_salt, "");
    assert.match(storedAdmin.password_hash, /^\$2[aby]\$\d\d\$/);
    assert.equal(await bcrypt.compare(testPassword, storedAdmin.password_hash), true);

    const repeatedSetup = await request("/api/auth/setup", {
      method: "POST",
      body: {
        name: "Another Administrator",
        email: "another.admin@example.com",
        password: testPassword,
        confirmPassword: testPassword,
      },
    });
    assert.equal(repeatedSetup.response.status, 409);

    const protectedBeforeLogin = await request("/api/bootstrap");
    assert.equal(protectedBeforeLogin.response.status, 401);
    const wrongEmail = await request("/api/auth/login", {
      method: "POST",
      body: { email: "wrong@example.com", password: testPassword },
    });
    assert.equal(wrongEmail.response.status, 401);
    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email: "TEST.ADMIN@EXAMPLE.COM", password: testPassword },
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.payload.adminName, "Test Administrator");
    assert.ok(sessionCookie);

    const emptyDashboard = await request("/api/bootstrap");
    assert.equal(emptyDashboard.payload.staff.length, 0);
    assert.equal(emptyDashboard.payload.stats.activeStaff, 0);
    assert.equal(emptyDashboard.payload.stats.todayPayable, 0);
    assert.equal(emptyDashboard.payload.stats.todayPayments, 0);
    assert.equal(emptyDashboard.payload.stats.todaySalaryPaid, 0);
    assert.equal(emptyDashboard.payload.stats.staffPaidToday, 0);
    assert.equal(emptyDashboard.payload.stats.cashToday, 0);
    assert.equal(emptyDashboard.payload.stats.gpayToday, 0);
    assert.equal(emptyDashboard.payload.stats.todayRemaining, 0);
    assert.equal(emptyDashboard.payload.stats.totalPending, 0);
    assert.equal(emptyDashboard.payload.stats.staffWithPending, 0);
    assert.equal(emptyDashboard.payload.stats.previousPending, 0);

    const logout = await request("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(logout.response.status, 200);
    const statusAfterLogout = await request("/api/auth/status");
    assert.equal(statusAfterLogout.payload.authenticated, false);
    const protectedAfterLogout = await request("/api/bootstrap");
    assert.equal(protectedAfterLogout.response.status, 401);

    const loginAgain = await request("/api/auth/login", {
      method: "POST",
      body: { email: "test.admin@example.com", password: testPassword },
    });
    assert.equal(loginAgain.response.status, 200);
    assert.equal((await request("/api/auth/status")).payload.authenticated, true);

    const today = todayKey();
    const yesterdayDate = new Date(`${today}T00:00:00.000Z`);
    yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
    const yesterday = yesterdayDate.toISOString().slice(0, 10);
    const createdStaff = await request("/api/staff", {
      method: "POST",
      body: { name: "Ravi", phone: "9999999999", dailySalary: 700, joiningDate: "2000-01-01" },
    });
    assert.equal(createdStaff.response.status, 201);
    const staff = createdStaff.payload.staff;

    const olderWork = await request("/api/daily-entries", {
      method: "POST",
      body: { staffId: staff.id, workingDate: yesterday, workCompleted: true, salaryAmount: 700 },
    });
    assert.equal(olderWork.response.status, 201);
    const olderRecord = olderWork.payload.entries[0];

    const todaysWork = await request("/api/daily-entries", {
      method: "POST",
      body: { staffId: staff.id, workingDate: today, workCompleted: true, salaryAmount: 700 },
    });
    assert.equal(todaysWork.response.status, 201);
    const todayRecord = todaysWork.payload.entries[0];

    const duplicateEntry = await request("/api/daily-entries", {
      method: "POST",
      body: { staffId: staff.id, workingDate: today, workCompleted: true, salaryAmount: 700 },
    });
    assert.equal(duplicateEntry.response.status, 409);

    const currentPayment = await request("/api/payments", {
      method: "POST",
      body: {
        requestId: "api-current-payment-0001",
        salaryRecordId: todayRecord.salaryRecordId,
        amount: 700,
        method: "CASH",
        paymentDate: today,
      },
    });
    assert.equal(currentPayment.response.status, 201);

    const partialPayment = await request("/api/payments", {
      method: "POST",
      body: {
        requestId: "api-older-partial-0001",
        salaryRecordId: olderRecord.salaryRecordId,
        amount: 300,
        method: "GPAY",
        paymentDate: today,
        gpayTransactionId: "GPAY-API-UNIQUE-001",
      },
    });
    assert.equal(partialPayment.response.status, 201);
    const afterPartial = await request("/api/bootstrap");
    assert.equal(afterPartial.payload.stats.todayPayable, 700);
    assert.equal(afterPartial.payload.stats.todayPayments, 1000);
    assert.equal(afterPartial.payload.stats.todaySalaryPaid, 700);
    assert.equal(afterPartial.payload.stats.previousPending, 400);
    assert.equal(afterPartial.payload.stats.cashToday, 700);
    assert.equal(afterPartial.payload.stats.gpayToday, 300);
    assert.equal(afterPartial.payload.stats.staffPaidToday, 1);

    const retry = await request("/api/payments", {
      method: "POST",
      body: {
        requestId: "api-older-partial-0001",
        salaryRecordId: olderRecord.salaryRecordId,
        amount: 300,
        method: "GPAY",
        paymentDate: today,
        gpayTransactionId: "GPAY-API-UNIQUE-001",
      },
    });
    assert.equal(retry.payload.duplicate, true);

    const overpayment = await request("/api/payments", {
      method: "POST",
      body: {
        requestId: "api-older-overpay-0001",
        salaryRecordId: olderRecord.salaryRecordId,
        amount: 401,
        method: "CASH",
        paymentDate: today,
      },
    });
    assert.equal(overpayment.response.status, 400);

    const finalPayment = await request("/api/payments", {
      method: "POST",
      body: {
        requestId: "api-older-final-0001",
        salaryRecordId: olderRecord.salaryRecordId,
        amount: 400,
        method: "CASH",
        paymentDate: today,
      },
    });
    assert.equal(finalPayment.response.status, 201);

    const finalState = await request("/api/bootstrap");
    assert.equal(finalState.payload.stats.todayPayments, 1400);
    assert.equal(finalState.payload.stats.todaySalaryPaid, 700);
    assert.equal(finalState.payload.stats.totalPending, 0);
    assert.equal(finalState.payload.pending.length, 0);

    const reversed = await request(`/api/payments/${currentPayment.payload.payment.id}/reverse`, {
      method: "POST",
      body: { adminPassword: testPassword, reason: "Integration test reversal" },
    });
    assert.equal(reversed.response.status, 200);
    assert.equal(reversed.payload.payment.status, "reversed");
    const afterReversal = await request("/api/bootstrap");
    assert.equal(afterReversal.payload.stats.todayPayments, 700);
    assert.equal(afterReversal.payload.stats.todaySalaryPaid, 0);
    assert.equal(afterReversal.payload.stats.totalPending, 700);

    const history = await request("/api/history");
    assert.equal(history.payload.payments.length, 3);
    const backup = await request("/api/backups", { method: "POST", body: {} });
    assert.equal(backup.response.status, 201);
    assert.ok(fs.existsSync(backup.payload.backup.path));

    const laterStaff = await request("/api/staff", {
      method: "POST",
      body: { name: "Meena", phone: "", dailySalary: 800, joiningDate: "2000-01-01" },
    });
    assert.equal(laterStaff.response.status, 201);
    const restored = await request("/api/backups/restore", {
      method: "POST",
      body: {
        fileName: backup.payload.backup.fileName,
        confirmation: "RESTORE",
        adminPassword: testPassword,
      },
    });
    assert.equal(restored.response.status, 200);
    assert.ok(restored.payload.safetyBackup);
    const restoredState = await request("/api/bootstrap");
    assert.equal(restoredState.payload.staff.length, 1);
    assert.equal(restoredState.payload.staff[0].name, "Ravi");
    assert.equal(restoredState.payload.recentPayments.length, 3);
    const audit = await request("/api/audit");
    assert.ok(audit.payload.audit.some((record) => record.action === "database_restored"));
  } finally {
    try {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    } finally {
      closeTestDatabase();
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalDatabasePath === undefined) delete process.env.SALARY_DATABASE_PATH;
      else process.env.SALARY_DATABASE_PATH = originalDatabasePath;
    }
  }
});
