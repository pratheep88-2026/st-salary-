const MONEY_LIMIT_PAISE = 1000000000000;

export function todayKey(now = new Date(), timeZone = "Asia/Kolkata") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function isDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function toPaise(value) {
  const input = String(value ?? "").trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(input)) return null;
  const amount = Number(input);
  if (!Number.isFinite(amount)) return null;
  const paise = Math.round((amount + Number.EPSILON) * 100);
  return paise > 0 && paise <= MONEY_LIMIT_PAISE ? paise : null;
}

export function fromPaise(value) {
  return Number(value || 0) / 100;
}

export function daysPending(workingDate, today) {
  return Math.max(0, Math.floor(
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${workingDate}T00:00:00.000Z`)) / 86400000,
  ));
}

export function dailyRecordBalances(db) {
  return db.prepare(`
    SELECT
      r.id AS record_id,
      r.staff_id,
      s.staff_code,
      s.name AS staff_name,
      r.attendance_id,
      r.working_date,
      r.salary_paise,
      r.notes,
      r.voided,
      r.created_at,
      r.updated_at,
      a.status AS attendance_status,
      COALESCE(SUM(CASE WHEN p.status = 'posted' THEN p.amount_paise ELSE 0 END), 0) AS paid_paise
    FROM DailySalaryRecords r
    JOIN Staff s ON s.id = r.staff_id
    JOIN Attendance a ON a.id = r.attendance_id
    LEFT JOIN SalaryPayments p ON p.salary_record_id = r.id
    GROUP BY r.id
  `).all();
}

function balanceView(row, today) {
  const paidPaise = Number(row.paid_paise || 0);
  const salaryPaise = Number(row.salary_paise || 0);
  const remainingPaise = Math.max(0, salaryPaise - paidPaise);
  return {
    recordId: row.record_id,
    attendanceId: row.attendance_id,
    staffId: row.staff_id,
    staffCode: row.staff_code,
    staffName: row.staff_name,
    workingDate: row.working_date,
    salaryAmount: fromPaise(salaryPaise),
    paidAmount: fromPaise(paidPaise),
    remainingAmount: fromPaise(remainingPaise),
    salaryPaise,
    paidPaise,
    remainingPaise,
    daysPending: daysPending(row.working_date, today),
    status: row.voided ? "corrected" : remainingPaise === 0 ? "paid" : paidPaise > 0 ? "partial" : "pending",
    voided: Boolean(row.voided),
    attendanceStatus: row.attendance_status,
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getPendingRecords(db, today = todayKey(), filters = {}) {
  const search = String(filters.search || "").trim().toLocaleLowerCase();
  return dailyRecordBalances(db)
    .map((row) => balanceView(row, today))
    .filter((record) => !record.voided && record.remainingPaise > 0 && record.workingDate <= today)
    .filter((record) => !search || record.staffName.toLocaleLowerCase().includes(search) || record.staffCode.toLocaleLowerCase().includes(search))
    .filter((record) => !filters.from || record.workingDate >= filters.from)
    .filter((record) => !filters.to || record.workingDate <= filters.to)
    .sort((a, b) => a.workingDate.localeCompare(b.workingDate) || a.staffName.localeCompare(b.staffName));
}

export function getDailyEntries(db, date) {
  const rows = db.prepare(`
    SELECT
      a.id AS attendance_id,
      a.staff_id,
      s.staff_code,
      s.name AS staff_name,
      s.phone,
      a.working_date,
      a.status AS attendance_status,
      a.notes AS attendance_notes,
      a.created_at AS attendance_created_at,
      r.id AS record_id,
      r.salary_paise,
      r.notes AS salary_notes,
      r.voided,
      COALESCE(SUM(CASE WHEN p.status = 'posted' THEN p.amount_paise ELSE 0 END), 0) AS paid_paise
    FROM Attendance a
    JOIN Staff s ON s.id = a.staff_id
    LEFT JOIN DailySalaryRecords r ON r.attendance_id = a.id
    LEFT JOIN SalaryPayments p ON p.salary_record_id = r.id
    WHERE a.working_date = ?
    GROUP BY a.id
    ORDER BY s.name COLLATE NOCASE
  `).all(date);
  return rows.map((row) => {
    const salaryPaise = Number(row.salary_paise || 0);
    const paidPaise = Number(row.paid_paise || 0);
    const voided = Boolean(row.voided);
    return {
      attendanceId: row.attendance_id,
      staffId: row.staff_id,
      staffCode: row.staff_code,
      staffName: row.staff_name,
      phone: row.phone,
      workingDate: row.working_date,
      attendanceStatus: row.attendance_status,
      salaryRecordId: row.record_id || null,
      salaryAmount: fromPaise(salaryPaise),
      paidAmount: fromPaise(paidPaise),
      remainingAmount: fromPaise(Math.max(0, salaryPaise - paidPaise)),
      status: voided ? "corrected" : !row.record_id ? "absent" : salaryPaise <= paidPaise ? "paid" : paidPaise ? "partial" : "pending",
      voided,
      notes: row.salary_notes || row.attendance_notes || "",
      createdAt: row.attendance_created_at,
    };
  });
}

export function getPaymentRows(db, filters = {}) {
  const clauses = [];
  const params = [];
  if (filters.id) { clauses.push("p.id = ?"); params.push(filters.id); }
  if (filters.search) {
    clauses.push("(lower(s.name) LIKE ? OR lower(s.staff_code) LIKE ?)");
    const query = `%${String(filters.search).trim().toLocaleLowerCase()}%`;
    params.push(query, query);
  }
  if (filters.from) { clauses.push("p.payment_date >= ?"); params.push(filters.from); }
  if (filters.to) { clauses.push("p.payment_date <= ?"); params.push(filters.to); }
  if (filters.method) { clauses.push("p.method = ?"); params.push(filters.method); }
  if (filters.status) { clauses.push("p.status = ?"); params.push(filters.status); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.min(50000, Math.max(1, Number(filters.limit) || 5000));
  const rows = db.prepare(`
    SELECT
      p.id,
      p.request_id AS requestId,
      p.staff_id AS staffId,
      s.staff_code AS staffCode,
      s.name AS staffName,
      p.salary_record_id AS salaryRecordId,
      r.working_date AS workingDate,
      r.salary_paise AS salaryPaise,
      p.amount_paise AS amountPaise,
      p.method,
      p.payment_date AS paymentDate,
      p.gpay_transaction_id AS gpayTransactionId,
      p.notes,
      p.status,
      p.reversed_at AS reversedAt,
      p.reversal_reason AS reversalReason,
      p.created_at AS paidAt,
      r.voided
    FROM SalaryPayments p
    JOIN Staff s ON s.id = p.staff_id
    JOIN DailySalaryRecords r ON r.id = p.salary_record_id
    ${where}
    ORDER BY p.payment_date DESC, p.created_at DESC
    LIMIT ?
  `).all(...params, limit);
  return rows.map((row) => ({
    ...row,
    salaryAmount: fromPaise(row.salaryPaise),
    amount: fromPaise(row.amountPaise),
    gpayTransactionId: row.gpayTransactionId || "",
    notes: row.notes || "",
    reversedAt: row.reversedAt || "",
    reversalReason: row.reversalReason || "",
    isPreviousSalary: row.workingDate < row.paymentDate,
    voided: Boolean(row.voided),
  }));
}

export function getDashboard(db, now = new Date()) {
  const today = todayKey(now);
  const balances = dailyRecordBalances(db).map((row) => balanceView(row, today)).filter((row) => !row.voided);
  const pending = balances.filter((row) => row.remainingPaise > 0 && row.workingDate <= today);
  const todayRecords = balances.filter((row) => row.workingDate === today);
  const todayPaymentTotals = db.prepare(`
    SELECT
      COALESCE(SUM(p.amount_paise), 0) AS total_paise,
      COALESCE(SUM(CASE WHEN p.method = 'CASH' THEN p.amount_paise ELSE 0 END), 0) AS cash_paise,
      COALESCE(SUM(CASE WHEN p.method = 'GPAY' THEN p.amount_paise ELSE 0 END), 0) AS gpay_paise,
      COALESCE(SUM(CASE WHEN r.working_date = p.payment_date THEN p.amount_paise ELSE 0 END), 0) AS same_day_salary_paise,
      COUNT(DISTINCT p.staff_id) AS staff_count
    FROM SalaryPayments p
    JOIN DailySalaryRecords r ON r.id = p.salary_record_id
    WHERE p.status = 'posted' AND p.payment_date = ?
  `).get(today);
  const todayPayments = getPaymentRows(db, { from: today, to: today, status: "posted", limit: 50000 });
  const sumPaise = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0);
  const methodSummary = {
    cash: Number(todayPaymentTotals.cash_paise),
    gpay: Number(todayPaymentTotals.gpay_paise),
  };
  const todayPayable = sumPaise(todayRecords, "salaryPaise");
  const todayRemaining = sumPaise(todayRecords, "remainingPaise");
  const todaySalaryPaid = Number(todayPaymentTotals.same_day_salary_paise);

  const start = new Date(`${today}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 13);
  const firstDate = start.toISOString().slice(0, 10);
  const dateKeys = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
  const paymentTotals = db.prepare(`
    SELECT payment_date AS date, SUM(amount_paise) AS amount_paise
    FROM SalaryPayments
    WHERE status = 'posted' AND payment_date BETWEEN ? AND ?
    GROUP BY payment_date
  `).all(firstDate, today);
  const earnedTotals = db.prepare(`
    SELECT working_date AS date, SUM(salary_paise) AS amount_paise
    FROM DailySalaryRecords
    WHERE voided = 0 AND working_date BETWEEN ? AND ?
    GROUP BY working_date
  `).all(firstDate, today);
  const paymentsByDate = new Map(paymentTotals.map((row) => [row.date, Number(row.amount_paise)]));
  const earnedByDate = new Map(earnedTotals.map((row) => [row.date, Number(row.amount_paise)]));
  const pendingByDate = new Map();
  for (const record of pending) {
    pendingByDate.set(record.workingDate, (pendingByDate.get(record.workingDate) || 0) + record.remainingPaise);
  }
  const dailyTrend = dateKeys.map((date) => ({
    date,
    payable: fromPaise(earnedByDate.get(date) || 0),
    paid: fromPaise(paymentsByDate.get(date) || 0),
    pending: fromPaise(pendingByDate.get(date) || 0),
  }));

  return {
    today,
    activeStaff: Number(db.prepare("SELECT COUNT(*) AS count FROM Staff WHERE status = 'active'").get().count),
    todayPayable: fromPaise(todayPayable),
    todayPayments: fromPaise(todayPaymentTotals.total_paise),
    todaySalaryPaid: fromPaise(todaySalaryPaid),
    staffPaidToday: Number(todayPaymentTotals.staff_count),
    cashToday: fromPaise(methodSummary.cash),
    gpayToday: fromPaise(methodSummary.gpay),
    totalPending: fromPaise(sumPaise(pending, "remainingPaise")),
    staffWithPending: new Set(pending.map((record) => record.staffId)).size,
    previousPending: fromPaise(sumPaise(pending.filter((record) => record.workingDate < today), "remainingPaise")),
    todayRemaining: fromPaise(todayRemaining),
    dailyTrend,
    methodSummary: {
      cash: fromPaise(methodSummary.cash),
      gpay: fromPaise(methodSummary.gpay),
    },
    todayPaymentRows: todayPayments,
  };
}

