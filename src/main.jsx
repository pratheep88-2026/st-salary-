import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownToLine, ArrowRight, Banknote, CalendarDays, Check, ChevronDown,
  CircleAlert, Clock3, FileSpreadsheet, FileText, History, LayoutDashboard,
  LogOut, Menu, Plus, Printer, Search, ShieldCheck, Smartphone, Users,
  WalletCards, X,
} from "lucide-react";
import "./styles.css";

const money = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2,
}).format(Number(value) || 0);
const fullMoney = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value) || 0);
const dateLabel = (value) => value
  ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value.slice(0, 10)}T00:00:00`))
  : "—";
const todayDate = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (kind) => parts.find((item) => item.type === kind).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
const safeText = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function App() {
  const [auth, setAuth] = useState(null);
  const [data, setData] = useState(null);
  const [page, setPage] = useState("Overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [entryDate, setEntryDate] = useState(todayDate());
  const [entries, setEntries] = useState([]);
  const [todayPayments, setTodayPayments] = useState([]);
  const [historyFilters, setHistoryFilters] = useState({ search: "", from: "", to: "", method: "", status: "" });
  const [historyPayments, setHistoryPayments] = useState([]);
  const [storageIssue, setStorageIssue] = useState("");

  const refresh = async () => {
    const next = await api("/api/bootstrap");
    setData(next);
    setError("");
    return next;
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await api("/api/auth/status");
        if (!active) return;
        setAuth(status);
        if (status.authenticated) {
          const next = await api("/api/bootstrap");
          if (active) setData(next);
        }
      } catch (problem) {
        if (!active) return;
        if (problem.payload?.databaseAvailable === false || problem.status === 503) {
          setAuth(problem.payload || { databaseAvailable: false });
          setStorageIssue(problem.message);
        } else {
          setError(problem.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (page !== "Daily entries" || !auth?.authenticated) return undefined;
    let active = true;
    api(`/api/daily-entries?date=${encodeURIComponent(entryDate)}`)
      .then((result) => { if (active) setEntries(result.entries); })
      .catch((problem) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [page, entryDate, auth]);

  useEffect(() => {
    if (page !== "Today's payments" || !auth?.authenticated) return undefined;
    let active = true;
    api("/api/payments/today")
      .then((result) => { if (active) setTodayPayments(result.payments); })
      .catch((problem) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [page, data, auth]);

  useEffect(() => {
    if (page !== "Payment history" || !auth?.authenticated) return undefined;
    let active = true;
    const query = new URLSearchParams(Object.entries(historyFilters).filter(([, value]) => value));
    query.set("limit", "50000");
    api(`/api/history?${query}`)
      .then((result) => { if (active) setHistoryPayments(result.payments); })
      .catch((problem) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [page, historyFilters, auth]);

  const notify = (message) => setToast(message);
  const reportError = (problem) => setError(problem.message);
  const submitAuth = async (form, setup) => {
    const result = await api(setup ? "/api/auth/setup" : "/api/auth/login", {
      method: "POST",
      body: JSON.stringify(form),
    });
    if (setup) {
      setAuth((current) => ({
        ...current,
        ...result,
        databaseAvailable: true,
        emailConfigured: true,
        authenticated: false,
      }));
      setData(null);
      return;
    }
    const next = await api("/api/bootstrap");
    setAuth((current) => ({ ...current, ...result, authenticated: true, databaseAvailable: true }));
    setData(next);
  };
  const submitStaff = async (form, staff) => {
    await api(staff ? `/api/staff/${staff.id}` : "/api/staff", {
      method: staff ? "PUT" : "POST",
      body: JSON.stringify(form),
    });
    setModal(null);
    notify(staff ? "Staff details updated." : "Staff member added.");
    await refresh();
  };
  const submitPayment = async (form) => {
    const result = await api("/api/payments", { method: "POST", body: JSON.stringify(form) });
    setModal(null);
    notify(result.duplicate ? "This payment request was already saved." : "Payment saved to the local salary database.");
    await refresh();
  };
  const submitDailyEntry = async (form) => {
    await api("/api/daily-entries", { method: "POST", body: JSON.stringify(form) });
    setEntries((await api(`/api/daily-entries?date=${encodeURIComponent(form.workingDate)}`)).entries);
    notify("Daily work and salary entry saved.");
    await refresh();
  };
  const deactivateStaff = async (staff) => {
    if (!window.confirm(`Deactivate ${staff.name}? Their salary and payment history will be retained.`)) return;
    try {
      await api(`/api/staff/${staff.id}/deactivate`, { method: "POST", body: "{}" });
      notify(`${staff.name} deactivated.`);
      await refresh();
    } catch (problem) { reportError(problem); }
  };
  const correctAttendance = async (attendanceId, form) => {
    await api(`/api/attendance/${attendanceId}/correct`, { method: "POST", body: JSON.stringify(form) });
    setEntries((await api(`/api/daily-entries?date=${encodeURIComponent(entryDate)}`)).entries);
    setModal(null);
    notify("Daily entry corrected and audit history saved.");
    await refresh();
  };
  const reversePayment = async (paymentId, form) => {
    await api(`/api/payments/${paymentId}/reverse`, { method: "POST", body: JSON.stringify(form) });
    setModal(null);
    notify("Payment reversed. The original transaction remains in history.");
    await refresh();
  };
  const goTo = (name) => {
    setPage(name);
    setMobileNav(false);
    setError("");
  };
  const reload = async () => {
    setLoading(true);
    try {
      const status = await api("/api/auth/status");
      setAuth(status);
      if (status.authenticated) await refresh();
      setStorageIssue("");
    } catch (problem) {
      setStorageIssue(problem.message);
      setAuth(problem.payload || { databaseAvailable: false });
    } finally { setLoading(false); }
  };
  const signOut = async () => {
    try { await api("/api/auth/logout", { method: "POST", body: "{}" }); }
    catch (problem) { reportError(problem); }
    setAuth((current) => ({ ...current, authenticated: false }));
    setData(null);
  };

  if (loading) return <div className="loading-screen"><div className="loader" /><span>Opening your local salary database</span></div>;
  if (auth?.databaseAvailable === false) return (
    <div className="loading-screen failure-screen">
      <img src="/logo.jpg" alt="ST Gold Covering" />
      <CircleAlert size={25} />
      <strong>Your D: drive salary database is unavailable.</strong>
      <p>{storageIssue || auth.error || "Connect the D: drive and try again. This app never switches to another storage location."}</p>
      <code className="database-path">{auth.databasePath || "D:\\ST_GOLD_COVERING\\data\\salary.db"}</code>
      <button className="button button-dark" onClick={reload}>Check again</button>
    </div>
  );
  if (!auth?.authenticated) return <SignIn auth={auth} error={error} onSubmit={submitAuth} />;
  if (!data) return (
    <div className="loading-screen failure-screen">
      <img src="/logo.jpg" alt="ST Gold Covering" />
      <CircleAlert size={25} />
      <strong>Could not load local salary records.</strong>
      <p>{error || "Check the D: drive connection and try again."}</p>
      <button className="button button-dark" onClick={() => refresh().catch(reportError)}>Try again</button>
    </div>
  );

  const staff = data.staff || [];
  const pending = data.pending || [];
  const staffForHistory = (person) => {
    setHistoryFilters((current) => ({ ...current, search: person.staffId, from: "", to: "", method: "", status: "" }));
    goTo("Payment history");
  };
  const exportHistoryPdf = async () => {
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
      const pdf = new jsPDF();
      pdf.setTextColor(130, 95, 21);
      pdf.setFontSize(18);
      pdf.text("ST GOLD COVERING", 14, 17);
      pdf.setTextColor(55, 52, 45);
      pdf.setFontSize(10);
      pdf.text("Daily Staff Salary Payment History", 14, 24);
      autoTable(pdf, {
        startY: 31,
        head: [["Staff", "Working date", "Payment date", "Method", "Status", "Amount"]],
        body: historyPayments.map((payment) => [
          payment.staffName, dateLabel(payment.workingDate), dateLabel(payment.paymentDate),
          payment.method, payment.status, fullMoney(payment.amount),
        ]),
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: [139, 103, 27] },
      });
      pdf.save("ST_GOLD_COVERING_Daily_Salary_History.pdf");
    } catch (problem) { reportError(problem); }
  };
  const downloadExcel = async (extra = {}) => {
    try {
      const query = new URLSearchParams(Object.entries({ ...historyFilters, ...extra }).filter(([, value]) => value));
      const response = await fetch(`/api/reports/excel?${query}`, { credentials: "same-origin" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Could not create the Excel report.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "ST_GOLD_COVERING_Daily_Salary_Report.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (problem) { reportError(problem); }
  };
  const printReceipt = (payment) => {
    const receiptWindow = window.open("", "_blank", "width=720,height=760");
    if (!receiptWindow) {
      setError("The receipt window was blocked. Allow pop-ups for localhost and try again.");
      return;
    }
    const safe = safeText;
    const previous = payment.isPreviousSalary ? "Older workday salary" : "Same-day salary";
    receiptWindow.document.write(`<!doctype html><html><head><title>Salary receipt - ${safe(payment.staffName)}</title><style>
      body{font-family:Arial,sans-serif;color:#302b20;padding:42px;max-width:620px;margin:auto}img{width:128px;height:auto;display:block;margin:0 auto 16px}.brand{text-align:center;color:#99721d;font-size:12px;letter-spacing:3px}.rule{border:0;border-top:1px solid #e8dfc7;margin:24px 0}.title{text-align:center;font-size:21px;margin:12px 0 4px}.sub{text-align:center;color:#847c6b;font-size:12px}.row{display:flex;justify-content:space-between;padding:13px 0;border-bottom:1px solid #eee9dc;font-size:14px}.row span{color:#827967}.row strong{font-weight:600}.amount{font-size:20px;color:#98721e}.foot{text-align:center;color:#8b826f;font-size:11px;margin-top:30px}@media print{body{padding:10px}}
      </style></head><body><img src="${window.location.origin}/logo.jpg" alt="ST Gold Covering"><div class="brand">ST GOLD COVERING</div><h1 class="title">Salary payment receipt</h1><div class="sub">${safe(previous)}</div><hr class="rule">
      <div class="row"><span>Staff member</span><strong>${safe(payment.staffName)}</strong></div><div class="row"><span>Working date</span><strong>${safe(dateLabel(payment.workingDate))}</strong></div><div class="row"><span>Payment date</span><strong>${safe(dateLabel(payment.paymentDate))}</strong></div><div class="row"><span>Payment time</span><strong>${safe(timeLabel(payment.paidAt))}</strong></div><div class="row"><span>Payment method</span><strong>${safe(payment.method)}</strong></div>${payment.gpayTransactionId ? `<div class="row"><span>GPay transaction ID</span><strong>${safe(payment.gpayTransactionId)}</strong></div>` : ""}${payment.notes ? `<div class="row"><span>Notes</span><strong>${safe(payment.notes)}</strong></div>` : ""}<div class="row"><span>Amount paid</span><strong class="amount">${safe(fullMoney(payment.amount))}</strong></div><div class="foot">This receipt is generated from the ST GOLD COVERING local salary register.</div></body></html>`);
    receiptWindow.document.close();
    receiptWindow.addEventListener("load", () => receiptWindow.print(), { once: true });
  };

  return (
    <div className="app-shell">
      <div className={`sidebar-backdrop ${mobileNav ? "visible" : ""}`} onClick={() => setMobileNav(false)} />
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand-lockup"><img src="/logo.jpg" alt="ST Gold Covering" className="brand-logo" /><span className="brand-caption">DAILY STAFF SALARY</span></div>
        <div className="nav-section-label">WORKSPACE</div>
        <nav className="nav-list" aria-label="Main navigation">
          <NavItem label="Overview" icon={LayoutDashboard} active={page === "Overview"} onClick={goTo} />
          <NavItem label="Staff" icon={Users} active={page === "Staff"} badge={data.stats.activeStaff} onClick={goTo} />
          <NavItem label="Daily entries" icon={CalendarDays} active={page === "Daily entries"} onClick={goTo} />
          <NavItem label="Pending salaries" icon={Clock3} active={page === "Pending salaries"} badge={pending.length} onClick={goTo} />
          <NavItem label="Today's payments" icon={WalletCards} active={page === "Today's payments"} onClick={goTo} />
          <NavItem label="Payment history" icon={History} active={page === "Payment history"} onClick={goTo} />
          <NavItem label="Backups & audit" icon={ShieldCheck} active={page === "Backups & audit"} onClick={goTo} />
        </nav>
        <div className="sidebar-bottom">
          <div className="storage-card"><div className="storage-icon"><ShieldCheck size={17} /></div><div><strong>Local & offline</strong><span>SQLite · D: drive only</span></div><span className="online-dot" /></div>
          <button className="nav-link signout-link" onClick={signOut}><LogOut size={17} /><span>Sign out</span></button>
          <div className="sidebar-footer">PRIVATE STAFF RECORDS<br />© {new Date().getFullYear()} ST GOLD COVERING</div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileNav(true)}><Menu size={21} /></button>
          <div className="breadcrumb"><span>Workspace</span><ArrowRight size={14} /><strong>{page}</strong></div>
          <div className="topbar-actions"><div className="date-pill"><CalendarDays size={16} /><span>{dateLabel(todayDate())}</span></div><div className="user-chip"><span className="user-avatar">A</span><span className="user-email">{data.adminName || "Administrator"}</span><ChevronDown size={14} /></div></div>
        </header>

        <div className="page-content">
          {error && <div className="error-banner" role="alert"><CircleAlert size={17} /><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError("")}><X size={16} /></button></div>}
          {page === "Overview" && <Dashboard stats={data.stats} pending={pending} recentPayments={data.recentPayments || []} goTo={goTo} onPay={() => setModal({ type: "payment" })} />}
          {page === "Staff" && <StaffPage staff={staff} onAdd={() => setModal({ type: "staff" })} onEdit={(person) => setModal({ type: "staff", staff: person })} onDeactivate={deactivateStaff} onHistory={staffForHistory} onProfile={(person) => setModal({ type: "profile", staff: person })} />}
          {page === "Daily entries" && <DailyEntriesPage staff={staff} entries={entries} date={entryDate} setDate={setEntryDate} today={data.stats.today} onSubmit={submitDailyEntry} onCorrect={(entry) => setModal({ type: "correct", entry })} onPay={(record) => setModal({ type: "payment", record })} />}
          {page === "Pending salaries" && <PendingPage pending={pending} onPay={(record) => setModal({ type: "payment", record })} />}
          {page === "Today's payments" && <TodayPage stats={data.stats} payments={todayPayments} onReceipt={printReceipt} onReverse={(payment) => setModal({ type: "reverse", payment })} onExcel={() => downloadExcel({ from: data.stats.today, to: data.stats.today, search: "", method: "", status: "" })} />}
          {page === "Payment history" && <HistoryPage payments={historyPayments} filters={historyFilters} setFilters={setHistoryFilters} onReceipt={printReceipt} onReverse={(payment) => setModal({ type: "reverse", payment })} onExcel={() => downloadExcel()} onYearExcel={() => downloadExcel({ year: String(new Date().getFullYear()), from: "", to: "", search: "", method: "", status: "" })} onPdf={exportHistoryPdf} />}
          {page === "Backups & audit" && <BackupAuditPage onError={reportError} onNotify={notify} onRestore={(backup) => setModal({ type: "restore", backup })} refreshKey={data} />}
        </div>
        <footer className="content-footer"><span>ST GOLD COVERING <i>·</i> DAILY SALARY MANAGEMENT · LOCAL SQLITE</span><button onClick={async () => { try { const result = await api("/api/backups", { method: "POST", body: "{}" }); notify(`Backup saved: ${result.backup.fileName}`); } catch (problem) { reportError(problem); } }}><ArrowDownToLine size={14} /> Create database backup</button></footer>
      </main>
      {modal?.type === "staff" && <StaffModal staff={modal.staff} onClose={() => setModal(null)} onSubmit={submitStaff} />}
      {modal?.type === "payment" && <PaymentModal staff={staff} initialRecord={modal.record} today={data.stats.today} onClose={() => setModal(null)} onSubmit={submitPayment} />}
      {modal?.type === "correct" && <CorrectionModal entry={modal.entry} onClose={() => setModal(null)} onSubmit={(form) => correctAttendance(modal.entry.attendanceId, form)} />}
      {modal?.type === "reverse" && <ReverseModal payment={modal.payment} onClose={() => setModal(null)} onSubmit={(form) => reversePayment(modal.payment.id, form)} />}
      {modal?.type === "profile" && <StaffProfileModal staff={modal.staff} onClose={() => setModal(null)} onReceipt={printReceipt} />}
      {modal?.type === "restore" && <RestoreModal backup={modal.backup} onClose={() => setModal(null)} onSubmit={async (form) => {
        const result = await api("/api/backups/restore", { method: "POST", body: JSON.stringify({ ...form, fileName: modal.backup.fileName }) });
        setModal(null);
        notify(`Restored ${result.restoredBackup}. Safety copy: ${result.safetyBackup}.`);
        await refresh();
      }} />}
      {toast && <div className="toast"><span className="toast-check"><Check size={14} /></span>{toast}</div>}
    </div>
  );
}

function SignIn({ auth, error, onSubmit }) {
  const setup = auth?.adminConfigured === false;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setFormError("");
    setNotice("");
    setSaving(true);
    try {
      await onSubmit(
        setup ? { name, email, password, confirmPassword } : { ...(auth?.emailConfigured ? { email } : {}), password },
        setup,
      );
      if (setup) {
        setName("");
        setPassword("");
        setConfirmPassword("");
        setNotice("Administrator registered. Sign in with your email and password.");
      }
    } catch (problem) { setFormError(problem.message); }
    finally { setSaving(false); }
  };
  return (
    <main className="signin-screen">
      <div className="signin-card">
        <img src="/logo.jpg" alt="ST Gold Covering" className="signin-logo" />
        <div className="eyebrow">PRIVATE STAFF PORTAL</div>
        <h1>Daily salary records,<br /><em>beautifully in balance.</em></h1>
        <p className="signin-description">Record attendance, daily earnings and payments. Your staff records stay in a local SQLite database on this computer's D: drive.</p>
        <div className="signin-security"><ShieldCheck size={18} /><span>Local administrator login <b>·</b> No cloud storage</span></div>
        {notice && <div className="signin-success" role="status">{notice}</div>}
        {(error || formError) && <div className="signin-error"><CircleAlert size={16} />{formError || error}</div>}
        <form className="auth-form" onSubmit={submit}>
          {setup && <label className="field"><span>Administrator name <b>*</b></span><input required maxLength="100" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>}
          {(setup || auth?.emailConfigured) && <label className="field"><span>Email address <b>*</b></span><input required type="email" maxLength="254" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
          <label className="field"><span>{setup ? "New password" : "Administrator password"} <b>*</b></span><input required minLength="12" maxLength="200" autoComplete={setup ? "new-password" : "current-password"} type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {setup && <label className="field"><span>Confirm password <b>*</b></span><input required minLength="12" maxLength="200" autoComplete="new-password" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>}
          <button className="button button-dark signin-button" disabled={saving}>{saving ? "Please wait…" : setup ? "Register administrator" : "Sign in"} <ArrowRight size={16} /></button>
        </form>
        {setup && <small className="setup-help">Use at least 12 characters. Your password is hashed using bcrypt and stored in the local database.</small>}
        <div className="signin-footer">ST GOLD COVERING <span>·</span> DAILY STAFF SALARY MANAGEMENT</div>
      </div>
      <div className="signin-side"><div className="gold-orbit orbit-one" /><div className="gold-orbit orbit-two" /><div className="side-quote">“Thoughtful records.<br /><span>Peace of mind.</span>”</div><div className="side-rule" /><span className="side-label">YOUR PEOPLE, ALWAYS IN BALANCE</span></div>
    </main>
  );
}

function NavItem({ label, icon: Icon, active, badge, onClick }) {
  return <button className={`nav-link ${active ? "nav-link-active" : ""}`} onClick={() => onClick(label)}><Icon size={18} strokeWidth={active ? 2 : 1.8} /><span>{label}</span>{badge > 0 && <span className={`nav-badge ${label === "Pending salaries" ? "nav-badge-gold" : ""}`}>{badge}</span>}</button>;
}

function PageHeading({ eyebrow, title, description, action }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

function StatCard({ label, value, note, icon: Icon, tone = "gold" }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={19} strokeWidth={1.8} /></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div><div className={`stat-corner ${tone}`} /></article>;
}

function Avatar({ name }) {
  return <span className="staff-avatar">{initials(name)}</span>;
}

function Dashboard({ stats, pending, recentPayments, goTo, onPay }) {
  const max = Math.max(1, ...stats.dailyTrend.map((item) => Math.max(item.payable, item.paid, item.pending)));
  const latest = recentPayments.slice(0, 5);
  return <>
    <PageHeading eyebrow="YOUR TEAM AT A GLANCE" title="Daily salary dashboard" description={`A clear view of staff work and salary activity for ${dateLabel(stats.today)}.`} action={<button className="button button-dark" onClick={onPay}><Plus size={17} /> Record payment</button>} />
    <section className="stat-grid daily-stat-grid">
      <StatCard label="Active staff" value={stats.activeStaff} note="Currently on your team" icon={Users} tone="gold" />
      <StatCard label="Today's salary payable" value={money(stats.todayPayable)} note="Work recorded for today" icon={CalendarDays} tone="lavender" />
      <StatCard label="Total paid today" value={money(stats.todayPayments)} note="Includes payments for older workdays" icon={WalletCards} tone="sage" />
      <StatCard label="Staff paid today" value={stats.staffPaidToday} note="Distinct staff receiving payment" icon={Users} tone="gold" />
      <StatCard label="Today's salary paid" value={money(stats.todaySalaryPaid)} note="Applied to today's work only" icon={Banknote} tone="sage" />
      <StatCard label="Cash paid today" value={money(stats.cashToday)} note="Posted payments by cash" icon={Banknote} tone="gold" />
      <StatCard label="GPay paid today" value={money(stats.gpayToday)} note="Posted payments by GPay" icon={Smartphone} tone="lavender" />
      <StatCard label="Total pending salary" value={money(stats.totalPending)} note={`${stats.staffWithPending} staff with a balance`} icon={Clock3} tone="rose" />
      <StatCard label="Previous pending salary" value={money(stats.previousPending)} note="Unpaid salary from earlier workdays" icon={Clock3} tone="rose" />
      <StatCard label="Today's remaining unpaid" value={money(stats.todayRemaining)} note="Unpaid balance for today's work" icon={CircleAlert} tone="lavender" />
    </section>
    <section className="dashboard-grid">
      <div className="panel chart-panel">
        <div className="panel-heading"><div><div className="eyebrow">LAST 14 DAYS</div><h2>Daily salary activity</h2></div><div className="chart-legend"><span className="legend-earned" /><i>Earned</i><span className="legend-paid" /><i>Paid</i><span className="legend-pending" /><i>Pending</i></div></div>
        <div className="daily-chart">{stats.dailyTrend.map((item) => <div className="daily-chart-column" key={item.date} title={`${dateLabel(item.date)} · Earned ${money(item.payable)} · Paid ${money(item.paid)} · Pending ${money(item.pending)}`}>
          <div className="daily-chart-bars"><i className="chart-earned" style={{ height: `${Math.max(item.payable ? 4 : 0, item.payable / max * 100)}%` }} /><i className="chart-paid" style={{ height: `${Math.max(item.paid ? 4 : 0, item.paid / max * 100)}%` }} /><i className="chart-pending" style={{ height: `${Math.max(item.pending ? 4 : 0, item.pending / max * 100)}%` }} /></div>
          <small>{new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${item.date}T12:00:00Z`))}</small>
        </div>)}</div>
        <div className="chart-footnote"><span><i className="footnote-dot" />Earned today {money(stats.todayPayable)}</span><span><i className="footnote-dot paid-dot" />Paid today {money(stats.todayPayments)}</span><button onClick={() => goTo("Payment history")}>View history <ArrowRight size={14} /></button></div>
      </div>
      <div className="panel payment-method-panel">
        <div className="panel-heading"><div><div className="eyebrow">TODAY · {dateLabel(stats.today).toUpperCase()}</div><h2>Payment methods</h2></div><button className="text-button" onClick={() => goTo("Today's payments")}>Details <ArrowRight size={14} /></button></div>
        <div className="method-card"><span className="method-icon cash-icon"><Banknote size={19} /></span><span className="method-label">Cash payments<small>Payment date is today</small></span><strong>{money(stats.cashToday)}</strong></div>
        <div className="method-card"><span className="method-icon gpay-icon"><Smartphone size={19} /></span><span className="method-label">GPay payments<small>Payment date is today</small></span><strong>{money(stats.gpayToday)}</strong></div>
        <div className="method-total"><span>Total received today</span><strong>{money(stats.todayPayments)}</strong></div>
        <div className="method-comparison">
          <div className="method-comparison-label"><span>Cash</span><strong>{money(stats.cashToday)}</strong></div>
          <div className="method-comparison-track"><i className="cash-share" style={{ width: `${stats.todayPayments ? stats.cashToday / stats.todayPayments * 100 : 0}%` }} /></div>
          <div className="method-comparison-label"><span>GPay</span><strong>{money(stats.gpayToday)}</strong></div>
          <div className="method-comparison-track"><i className="gpay-share" style={{ width: `${stats.todayPayments ? stats.gpayToday / stats.todayPayments * 100 : 0}%` }} /></div>
        </div>
      </div>
    </section>
    <section className="bottom-grid">
      <div className="panel table-panel"><div className="panel-heading"><div><div className="eyebrow">NEEDS YOUR ATTENTION</div><h2>Pending salary <span className="heading-count">{pending.length}</span></h2></div><button className="text-button" onClick={() => goTo("Pending salaries")}>View all <ArrowRight size={14} /></button></div>
        {pending.length ? <div className="compact-list">{pending.slice(0, 5).map((record) => <div className="compact-row" key={record.recordId}><Avatar name={record.staffName} /><div className="compact-person"><strong>{record.staffName}</strong><span>{dateLabel(record.workingDate)} · {record.daysPending} day{record.daysPending === 1 ? "" : "s"} pending</span></div><strong className="compact-amount">{money(record.remainingAmount)}</strong><button className="small-pay-button" onClick={() => onPay(record)}>Pay</button></div>)}</div> : <EmptyState title="All caught up" detail="No unpaid daily salary records." />}
      </div>
      <div className="panel table-panel"><div className="panel-heading"><div><div className="eyebrow">MOST RECENT</div><h2>Latest payments</h2></div><button className="text-button" onClick={() => goTo("Payment history")}>Payment history <ArrowRight size={14} /></button></div>
        {latest.length ? <div className="compact-list">{latest.map((payment) => <div className="compact-row" key={payment.id}><Avatar name={payment.staffName} /><div className="compact-person"><strong>{payment.staffName}</strong><span>{dateLabel(payment.workingDate)} · {payment.method}</span></div><strong className="compact-amount">{money(payment.amount)}</strong><span className="payment-time">{timeLabel(payment.paidAt)}</span></div>)}</div> : <EmptyState title="No payments yet" detail="Saved salary payments will appear here." />}
      </div>
    </section>
  </>;
}

function EmptyState({ title, detail }) {
  return <div className="empty-state"><span className="empty-state-icon"><FileText size={20} /></span><strong>{title}</strong><p>{detail}</p></div>;
}

function StaffPage({ staff, onAdd, onEdit, onDeactivate, onHistory, onProfile }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("active");
  const staffVisible = staff.filter((person) => {
    if (filter === "active" && person.status !== "active") return false;
    if (filter === "inactive" && person.status !== "inactive") return false;
    return !query || `${person.name} ${person.phone} ${person.staffId}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());
  });
  return <>
    <PageHeading eyebrow="YOUR PEOPLE" title="Staff management" description="Manage staff profiles, daily salary amounts and individual work/payment history." action={<button className="button button-dark" onClick={onAdd}><Plus size={17} /> Add staff member</button>} />
    <div className="panel listing-panel">
      <div className="list-toolbar"><div className="segmented-control"><button className={filter === "active" ? "selected" : ""} onClick={() => setFilter("active")}>Active staff</button><button className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}>Everyone</button><button className={filter === "inactive" ? "selected" : ""} onClick={() => setFilter("inactive")}>Inactive</button></div><label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, ID or phone" /></label></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>STAFF MEMBER</th><th>PHONE</th><th>DAILY SALARY</th><th>JOINED</th><th>STATUS</th><th /></tr></thead><tbody>
        {staffVisible.map((person) => <tr key={person.id}><td><button className="person-link" onClick={() => onProfile(person)}><span className="person-cell"><Avatar name={person.name} /><span><strong>{person.name}</strong><small>{person.staffId}</small></span></span></button></td><td>{person.phone || "—"}</td><td className="table-money">{money(person.dailySalary)}</td><td>{dateLabel(person.joiningDate)}</td><td><span className={`status-pill ${person.status === "active" ? "status-active" : "status-inactive"}`}><i />{person.status}</span></td><td><div className="row-actions"><button title="View staff profile" aria-label={`View ${person.name}'s profile`} onClick={() => onProfile(person)}><Users size={16} /></button><button title="View payment history" aria-label={`View ${person.name}'s history`} onClick={() => onHistory(person)}><History size={16} /></button><button title="Edit staff" aria-label={`Edit ${person.name}`} onClick={() => onEdit(person)}><FileText size={16} /></button>{person.status === "active" && <button title="Deactivate staff" aria-label={`Deactivate ${person.name}`} onClick={() => onDeactivate(person)}><LogOut size={16} /></button>}</div></td></tr>)}
      </tbody></table></div>
      {!staffVisible.length && <EmptyState title="No staff found" detail={staff.length ? "Try another search or staff filter." : "Add your first staff member to begin."} />}
      <div className="table-footer">{staffVisible.length} staff member{staffVisible.length === 1 ? "" : "s"}<span>Staff IDs are generated and retained permanently</span></div>
    </div>
  </>;
}

function DailyEntriesPage({ staff, entries, date, setDate, today, onSubmit, onCorrect, onPay }) {
  const activeStaff = staff.filter((person) => person.status === "active");
  const [form, setForm] = useState({ staffId: activeStaff[0]?.id || "", workCompleted: true, salaryAmount: activeStaff[0]?.dailySalary || "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  useEffect(() => {
    const selected = staff.find((person) => person.id === form.staffId);
    if (selected && !form.salaryAmount) setForm((current) => ({ ...current, salaryAmount: selected.dailySalary }));
  }, [staff, form.staffId, form.salaryAmount]);
  const updateStaff = (staffId) => {
    const person = staff.find((item) => item.id === staffId);
    setForm((current) => ({ ...current, staffId, salaryAmount: person?.dailySalary || "" }));
  };
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      await onSubmit({ ...form, workingDate: date, salaryAmount: form.workCompleted ? Number(form.salaryAmount) : undefined });
      setForm((current) => ({ ...current, notes: "" }));
    } catch (problem) { setFormError(problem.message); }
    finally { setSaving(false); }
  };
  return <>
    <PageHeading eyebrow="ATTENDANCE & DAILY WAGES" title="Daily work entries" description="Only record salary for days worked. Absent days do not generate salary dues." action={<label className="today-date-chip"><CalendarDays size={16} /><input aria-label="Working date" type="date" max={today} value={date} onChange={(event) => setDate(event.target.value)} /></label>} />
    <section className="daily-entry-layout">
      <div className="panel daily-form-panel"><div className="panel-heading"><div><div className="eyebrow">NEW DAILY RECORD</div><h2>Record attendance and salary</h2></div></div>
        <form className="form-grid daily-entry-form" onSubmit={submit}>
          <label className="field full-field"><span>Staff member <b>*</b></span><select required value={form.staffId} onChange={(event) => updateStaff(event.target.value)}>{activeStaff.map((person) => <option value={person.id} key={person.id}>{person.name} · {person.staffId}</option>)}</select></label>
          <label className="field"><span>Working date <b>*</b></span><input required type="date" max={today} value={date} onChange={(event) => setDate(event.target.value)} /></label>
          <label className="field"><span>Attendance <b>*</b></span><select value={form.workCompleted ? "worked" : "absent"} onChange={(event) => setForm((current) => ({ ...current, workCompleted: event.target.value === "worked" }))}><option value="worked">Work completed</option><option value="absent">Absent / no work</option></select></label>
          {form.workCompleted && <label className="field"><span>Daily salary (₹) <b>*</b></span><input required min="0.01" step="0.01" type="number" value={form.salaryAmount} onChange={(event) => setForm((current) => ({ ...current, salaryAmount: event.target.value }))} /></label>}
          <label className="field"><span>Notes</span><input maxLength="500" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Optional" /></label>
          {formError && <div className="form-error full-field"><CircleAlert size={15} />{formError}</div>}
          <div className="modal-actions full-field"><button className="button button-dark" disabled={saving || !activeStaff.length}>{saving ? "Saving…" : "Save daily entry"}</button></div>
          {!activeStaff.length && <div className="form-error full-field">Add an active staff member before recording daily work.</div>}
        </form>
      </div>
      <div className="panel daily-entry-summary"><div className="eyebrow">SELECTED DATE</div><h2>{dateLabel(date)}</h2><strong>{entries.length}</strong><span>staff attendance record{entries.length === 1 ? "" : "s"}</span><div className="summary-rule" /><span>Salary payable</span><strong>{money(entries.reduce((sum, entry) => sum + Number(entry.salaryAmount || 0), 0))}</strong><small>Absent and non-working days stay at ₹0.</small></div>
    </section>
    <div className="panel listing-panel daily-table-panel"><div className="panel-heading inside-panel-heading"><div><div className="eyebrow">WORKDAY REGISTER</div><h2>Entries for {dateLabel(date)}</h2></div><span className="record-count">{entries.length} record{entries.length === 1 ? "" : "s"}</span></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>STAFF MEMBER</th><th>ATTENDANCE</th><th>DAILY SALARY</th><th>PAID</th><th>REMAINING</th><th>STATUS</th><th /></tr></thead><tbody>
        {entries.map((entry) => <tr key={entry.attendanceId}><td><div className="person-cell"><Avatar name={entry.staffName} /><span><strong>{entry.staffName}</strong><small>{entry.staffCode}</small></span></div></td><td>{entry.attendanceStatus === "worked" ? "Work completed" : "Absent"}</td><td className="table-money">{entry.salaryRecordId ? money(entry.salaryAmount) : "—"}</td><td>{entry.salaryRecordId ? money(entry.paidAmount) : "—"}</td><td className={entry.remainingAmount ? "amount-due" : ""}>{entry.salaryRecordId ? money(entry.remainingAmount) : "—"}</td><td><StatusPill value={entry.status} /></td><td><div className="row-actions">{entry.salaryRecordId && entry.remainingAmount > 0 && <button title="Pay this daily salary" aria-label={`Pay ${entry.staffName}'s salary`} onClick={() => onPay({ recordId: entry.salaryRecordId, staffId: entry.staffId, staffName: entry.staffName, workingDate: entry.workingDate, salaryAmount: entry.salaryAmount, paidAmount: entry.paidAmount, remainingAmount: entry.remainingAmount })}><Banknote size={16} /></button>}<button title="Correct attendance" aria-label={`Correct ${entry.staffName}'s entry`} onClick={() => onCorrect(entry)}><FileText size={16} /></button></div></td></tr>)}
      </tbody></table></div>
      {!entries.length && <EmptyState title="No daily entries" detail="Select a staff member and record work completed or absence for this date." />}
    </div>
  </>;
}

function PendingPage({ pending, onPay }) {
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const visible = pending.filter((record) =>
    (!search || `${record.staffName} ${record.staffCode}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
    && (!from || record.workingDate >= from)
    && (!to || record.workingDate <= to));
  const total = visible.reduce((sum, record) => sum + Number(record.remainingAmount), 0);
  return <>
    <PageHeading eyebrow="SALARIES TO SETTLE" title="Pending daily salary" description="Every unpaid workday stays separate until its remaining balance is actually paid." action={<span className="pending-total">{money(total)}<small>FILTERED OUTSTANDING</small></span>} />
    <div className="panel listing-panel">
      <div className="pending-intro"><span className="pending-intro-icon"><Clock3 size={18} /></span><span><strong>Pending amounts never expire automatically</strong><small>Partial payments reduce the selected workday balance while preserving every transaction.</small></span></div>
      <div className="history-filters"><label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search staff name or ID" /></label><input aria-label="Pending from date" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /><input aria-label="Pending to date" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>STAFF MEMBER</th><th>WORKING DATE</th><th>DAILY SALARY</th><th>AMOUNT PAID</th><th>REMAINING</th><th>DAYS PENDING</th><th>STATUS</th><th /></tr></thead><tbody>
        {visible.map((record) => <tr key={record.recordId}><td><div className="person-cell"><Avatar name={record.staffName} /><span><strong>{record.staffName}</strong><small>{record.staffCode}</small></span></div></td><td>{dateLabel(record.workingDate)}</td><td>{money(record.salaryAmount)}</td><td>{money(record.paidAmount)}</td><td className="table-money amount-due">{money(record.remainingAmount)}</td><td>{record.daysPending}</td><td><StatusPill value={record.status} /></td><td><button className="button button-small button-gold" onClick={() => onPay(record)}>Pay pending <ArrowRight size={14} /></button></td></tr>)}
      </tbody></table></div>
      {!visible.length && <EmptyState title={pending.length ? "No matching salary records" : "No pending salary"} detail={pending.length ? "Change the staff or date filters." : "Unpaid daily records will remain here until settled."} />}
      <div className="table-footer">{visible.length} pending daily record{visible.length === 1 ? "" : "s"}<span>Each row represents one staff member and workday</span></div>
    </div>
  </>;
}

function TodayPage({ stats, payments, onReceipt, onReverse, onExcel }) {
  const posted = payments.filter((payment) => payment.status === "posted");
  const cash = posted.filter((payment) => payment.method === "CASH");
  const gpay = posted.filter((payment) => payment.method === "GPAY");
  return <>
    <PageHeading eyebrow="DAILY SALARY REPORT" title="Today's payments" description={`Payments recorded on ${dateLabel(stats.today)}. Older workday payments are included in paid totals.`} action={<div className="export-actions"><span className="today-date-chip"><CalendarDays size={16} />{dateLabel(stats.today)}</span><button className="button button-outline" onClick={onExcel}><FileSpreadsheet size={16} /> Daily Excel</button></div>} />
    <div className="today-summary-grid"><TodaySummary label="Total paid today" value={money(stats.todayPayments)} note={`${new Set(posted.map((item) => item.staffId)).size} staff paid`} icon={WalletCards} /><TodaySummary label="Cash payments" value={money(stats.cashToday)} note={`${cash.length} transaction${cash.length === 1 ? "" : "s"}`} icon={Banknote} /><TodaySummary label="GPay payments" value={money(stats.gpayToday)} note={`${gpay.length} transaction${gpay.length === 1 ? "" : "s"}`} icon={Smartphone} /></div>
    <div className="panel listing-panel">
      <div className="panel-heading inside-panel-heading"><div><div className="eyebrow">PAYMENT REGISTER</div><h2>Individual transactions</h2></div><span className="record-count">{posted.length} posted</span></div>
      <PaymentTable payments={payments} onReceipt={onReceipt} onReverse={onReverse} />
      {!payments.length && <EmptyState title="No payments recorded today" detail="Payments saved with today's payment date appear here." />}
      <div className="table-footer">Report date: {dateLabel(stats.today)}<span>Paid totals include payments for older workdays</span></div>
    </div>
  </>;
}

function TodaySummary({ label, value, note, icon: Icon }) {
  return <div className="panel today-summary"><div className="today-summary-icon"><Icon size={19} /></div><span>{label}</span><strong>{value}</strong><small>{note}</small></div>;
}

function HistoryPage({ payments, filters, setFilters, onReceipt, onReverse, onExcel, onYearExcel, onPdf }) {
  const update = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  return <>
    <PageHeading eyebrow="A COMPLETE RECORD" title="Payment history" description="Search payments by staff and date, review payment details, print receipts or export reports." action={<div className="export-actions"><button className="button button-outline" onClick={onExcel}><FileSpreadsheet size={16} /> Filtered Excel</button><button className="button button-outline" onClick={onYearExcel}><FileSpreadsheet size={16} /> Year report</button><button className="button button-dark" onClick={onPdf}><FileText size={16} /> PDF report</button></div>} />
    <div className="panel listing-panel">
      <div className="history-filters">
        <label className="search-field"><Search size={16} /><input value={filters.search} onChange={(event) => update("search", event.target.value)} placeholder="Search staff name or ID" /></label>
        <input aria-label="Payments from date" type="date" value={filters.from} onChange={(event) => update("from", event.target.value)} />
        <input aria-label="Payments to date" type="date" value={filters.to} onChange={(event) => update("to", event.target.value)} />
        <select aria-label="Filter by method" value={filters.method} onChange={(event) => update("method", event.target.value)}><option value="">All methods</option><option value="CASH">Cash</option><option value="GPAY">GPay</option></select>
        <select aria-label="Filter by payment status" value={filters.status} onChange={(event) => update("status", event.target.value)}><option value="">All payment status</option><option value="posted">Posted</option><option value="reversed">Reversed</option></select>
        <button className="clear-filters" onClick={() => setFilters({ search: "", from: "", to: "", method: "", status: "" })}>Clear</button>
      </div>
      <PaymentTable payments={payments} onReceipt={onReceipt} onReverse={onReverse} />
      {!payments.length && <EmptyState title="No matching payments" detail="Change the filters or record a salary payment to start your history." />}
      <div className="table-footer">Showing {payments.length} payment{payments.length === 1 ? "" : "s"}<span>Financial history is retained; corrections require administrator authorization</span></div>
    </div>
  </>;
}

function PaymentTable({ payments, onReceipt, onReverse }) {
  return <div className="table-scroll"><table className="data-table"><thead><tr><th>STAFF MEMBER</th><th>WORKING DATE</th><th>PAYMENT DATE & TIME</th><th>METHOD</th><th>AMOUNT</th><th>CLASSIFICATION</th><th>STATUS</th><th /></tr></thead><tbody>
    {payments.map((payment) => <tr key={payment.id}><td><div className="person-cell"><Avatar name={payment.staffName} /><span><strong>{payment.staffName}</strong><small>{payment.staffCode}</small></span></div></td><td>{dateLabel(payment.workingDate)}</td><td>{dateLabel(payment.paymentDate)}<small className="table-subtext">{timeLabel(payment.paidAt)}</small></td><td><MethodBadge method={payment.method} /></td><td className="table-money">{money(payment.amount)}</td><td>{payment.isPreviousSalary ? "Previous pending salary" : "Same-day salary"}</td><td><StatusPill value={payment.status} /></td><td><div className="row-actions"><button className="receipt-button" onClick={() => onReceipt(payment)} title="Print salary receipt"><Printer size={16} /></button>{payment.status === "posted" && <button onClick={() => onReverse(payment)} title="Reverse payment" aria-label={`Reverse payment ${payment.id}`}><CircleAlert size={16} /></button>}</div></td></tr>)}
  </tbody></table></div>;
}

function MethodBadge({ method }) {
  return <span className={`method-badge ${method === "GPAY" ? "method-gpay" : "method-cash"}`}>{method === "GPAY" ? <Smartphone size={14} /> : <Banknote size={14} />}{method}</span>;
}

function StatusPill({ value }) {
  const label = String(value || "").replaceAll("_", " ");
  const tone = ["active", "paid", "posted", "worked"].includes(value) ? "status-active" : ["partial"].includes(value) ? "status-partial" : ["reversed", "inactive", "absent", "corrected"].includes(value) ? "status-inactive" : "status-pending";
  return <span className={`status-pill ${tone}`}><i />{label}</span>;
}

function timeLabel(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(value));
}

function StaffModal({ staff, onClose, onSubmit }) {
  const [form, setForm] = useState({
    name: staff?.name || "",
    phone: staff?.phone || "",
    dailySalary: staff?.dailySalary ?? "",
    joiningDate: staff?.joiningDate || todayDate(),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const change = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try { await onSubmit({ ...form, dailySalary: Number(form.dailySalary) }, staff); }
    catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  };
  return <Modal title={staff ? "Edit staff member" : "Add a staff member"} description="Staff details and daily salary amounts are saved in the local SQLite database." onClose={onClose}>
    <form className="form-grid" onSubmit={submit}>
      <label className="field full-field"><span>Staff member name <b>*</b></span><input required maxLength="100" autoFocus value={form.name} onChange={(event) => change("name", event.target.value)} placeholder="e.g. Ravi Kumar" /></label>
      <label className="field"><span>Phone number</span><input type="tel" maxLength="30" value={form.phone} onChange={(event) => change("phone", event.target.value)} placeholder="Optional" /></label>
      <label className="field"><span>Daily salary (₹) <b>*</b></span><input required min="0.01" step="0.01" type="number" value={form.dailySalary} onChange={(event) => change("dailySalary", event.target.value)} placeholder="700" /></label>
      <label className="field full-field"><span>Joining date <b>*</b></span><input required type="date" max={todayDate()} value={form.joiningDate} onChange={(event) => change("joiningDate", event.target.value)} /></label>
      {error && <div className="form-error full-field"><CircleAlert size={15} />{error}</div>}
      <div className="modal-actions full-field"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={saving}>{saving ? "Saving…" : staff ? "Save changes" : "Add staff member"}</button></div>
    </form>
  </Modal>;
}

function PaymentModal({ staff, initialRecord, today, onClose, onSubmit }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [records, setRecords] = useState([]);
  const [recordId, setRecordId] = useState(initialRecord?.recordId || "");
  const [loadingRecords, setLoadingRecords] = useState(true);
  const [form, setForm] = useState({ amount: initialRecord?.remainingAmount || "", method: "CASH", paymentDate: today, gpayTransactionId: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([api("/api/pending"), api(`/api/daily-entries?date=${encodeURIComponent(today)}`)])
      .then(([pendingResult, dailyResult]) => {
        const daily = dailyResult.entries.filter((entry) => entry.salaryRecordId && entry.remainingAmount > 0).map((entry) => ({
          recordId: entry.salaryRecordId,
          staffId: entry.staffId,
          staffName: entry.staffName,
          staffCode: entry.staffCode,
          workingDate: entry.workingDate,
          salaryAmount: entry.salaryAmount,
          paidAmount: entry.paidAmount,
          remainingAmount: entry.remainingAmount,
        }));
        const combined = [...pendingResult.pending, ...daily].filter((record, index, list) => list.findIndex((item) => item.recordId === record.recordId) === index);
        if (active) {
          setRecords(combined);
          const chosen = initialRecord?.recordId || (initialRecord?.id && combined.some((item) => item.recordId === initialRecord.id) ? initialRecord.id : "");
          const selected = combined.find((record) => record.recordId === chosen) || combined[0];
          setRecordId(selected?.recordId || "");
          setForm((current) => ({ ...current, amount: initialRecord ? initialRecord.remainingAmount : selected?.remainingAmount || "" }));
        }
      })
      .catch((problem) => { if (active) setError(problem.message); })
      .finally(() => { if (active) setLoadingRecords(false); });
    return () => { active = false; };
  }, [today, initialRecord]);
  const selected = records.find((record) => record.recordId === recordId);
  const staffOptions = staff.filter((person) => records.some((record) => record.staffId === person.id));
  const selectStaff = (staffId) => {
    const record = records.find((item) => item.staffId === staffId);
    setRecordId(record?.recordId || "");
    setForm((current) => ({ ...current, amount: record?.remainingAmount || "" }));
  };
  const selectRecord = (value) => {
    const record = records.find((item) => item.recordId === value);
    setRecordId(value);
    setForm((current) => ({ ...current, amount: record?.remainingAmount || "" }));
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await onSubmit({
        requestId,
        salaryRecordId: recordId,
        amount: Number(form.amount),
        method: form.method,
        paymentDate: form.paymentDate,
        gpayTransactionId: form.gpayTransactionId,
        notes: form.notes,
      });
    } catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  };
  return <Modal title="Record daily salary payment" description="Select the exact workday balance. A payment today for earlier work is still counted as money paid today." onClose={onClose}>
    {loadingRecords ? <div className="modal-empty"><div className="loader" /></div> : records.length ? <form className="form-grid" onSubmit={submit}>
      <label className="field full-field"><span>Staff member <b>*</b></span><select required value={selected?.staffId || ""} onChange={(event) => selectStaff(event.target.value)}>{staffOptions.map((person) => <option value={person.id} key={person.id}>{person.name} · {person.staffId}</option>)}</select></label>
      <label className="field full-field"><span>Pending daily salary record <b>*</b></span><select required value={recordId} onChange={(event) => selectRecord(event.target.value)}>{records.filter((record) => record.staffId === selected?.staffId).map((record) => <option key={record.recordId} value={record.recordId}>{dateLabel(record.workingDate)} · Balance {money(record.remainingAmount)}</option>)}</select></label>
      <div className="balance-callout full-field"><span>{selected ? `${selected.staffName} · work on ${dateLabel(selected.workingDate)}` : "Remaining salary balance"}</span><strong>{money(selected?.remainingAmount || 0)}</strong></div>
      <label className="field"><span>Amount to pay (₹) <b>*</b></span><input required type="number" min="0.01" max={selected?.remainingAmount || 0} step="0.01" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} /></label>
      <label className="field"><span>Payment method <b>*</b></span><select value={form.method} onChange={(event) => setForm((current) => ({ ...current, method: event.target.value, gpayTransactionId: event.target.value === "GPAY" ? current.gpayTransactionId : "" }))}><option value="CASH">Cash</option><option value="GPAY">GPay</option></select></label>
      <label className="field"><span>Payment date <b>*</b></span><input required type="date" max={today} min={selected?.workingDate} value={form.paymentDate} onChange={(event) => setForm((current) => ({ ...current, paymentDate: event.target.value }))} /></label>
      <label className="field"><span>GPay transaction ID</span><input maxLength="100" disabled={form.method !== "GPAY"} value={form.gpayTransactionId} onChange={(event) => setForm((current) => ({ ...current, gpayTransactionId: event.target.value }))} placeholder="Optional" /></label>
      <label className="field full-field"><span>Notes</span><textarea rows="2" maxLength="500" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Optional payment note" /></label>
      {error && <div className="form-error full-field"><CircleAlert size={15} />{error}</div>}
      <div className="modal-actions full-field"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={saving || !selected}>{saving ? "Saving…" : selected?.workingDate === today ? "Pay today's salary" : "Pay pending salary"}</button></div>
    </form> : <div className="empty-state modal-empty"><span className="empty-state-icon"><Check size={20} /></span><strong>No salary balance to pay</strong><p>Record a completed workday before saving a salary payment.</p><button className="button button-outline" onClick={onClose}>Close</button></div>}
  </Modal>;
}

function CorrectionModal({ entry, onClose, onSubmit }) {
  const [workCompleted, setWorkCompleted] = useState(entry.attendanceStatus === "worked");
  const [salaryAmount, setSalaryAmount] = useState(entry.salaryAmount || "");
  const [adminPassword, setAdminPassword] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try { await onSubmit({ workCompleted, salaryAmount: workCompleted ? Number(salaryAmount) : undefined, adminPassword, reason }); }
    catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  };
  return <Modal title="Correct daily entry" description="Corrections require the administrator password and a reason. The change is added to the audit history." onClose={onClose}>
    <form className="form-grid" onSubmit={submit}>
      <div className="balance-callout full-field"><span>{entry.staffName} · {dateLabel(entry.workingDate)}</span><strong>{entry.attendanceStatus === "worked" ? money(entry.salaryAmount) : "Absent"}</strong></div>
      <label className="field full-field"><span>Correct attendance</span><select value={workCompleted ? "worked" : "absent"} onChange={(event) => setWorkCompleted(event.target.value === "worked")}><option value="worked">Work completed</option><option value="absent">Absent / no work</option></select></label>
      {workCompleted && <label className="field full-field"><span>Correct daily salary (₹) <b>*</b></span><input required min="0.01" step="0.01" type="number" value={salaryAmount} onChange={(event) => setSalaryAmount(event.target.value)} /></label>}
      <label className="field full-field"><span>Reason for correction <b>*</b></span><textarea required maxLength="500" rows="2" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label className="field full-field"><span>Administrator password <b>*</b></span><input required type="password" autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} /></label>
      {error && <div className="form-error full-field"><CircleAlert size={15} />{error}</div>}
      <div className="modal-actions full-field"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving}>{saving ? "Saving…" : "Save correction"}</button></div>
    </form>
  </Modal>;
}

function ReverseModal({ payment, onClose, onSubmit }) {
  const [adminPassword, setAdminPassword] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try { await onSubmit({ adminPassword, reason }); }
    catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  };
  return <Modal title="Reverse payment" description="The payment will be excluded from balances but its original details will remain in the permanent payment and audit history." onClose={onClose}>
    <form className="form-grid" onSubmit={submit}>
      <div className="balance-callout full-field"><span>{payment.staffName} · {dateLabel(payment.workingDate)} · {payment.method}</span><strong>{money(payment.amount)}</strong></div>
      <label className="field full-field"><span>Reason for reversal <b>*</b></span><textarea required rows="2" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label className="field full-field"><span>Administrator password <b>*</b></span><input required type="password" autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} /></label>
      {error && <div className="form-error full-field"><CircleAlert size={15} />{error}</div>}
      <div className="modal-actions full-field"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving}>{saving ? "Saving…" : "Confirm reversal"}</button></div>
    </form>
  </Modal>;
}

function StaffProfileModal({ staff, onClose, onReceipt }) {
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api(`/api/staff/${staff.id}`).then((result) => { if (active) setProfile(result); }).catch((problem) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [staff.id]);
  return <Modal title={staff.name} description={`${staff.staffId} · Individual daily salary history`} onClose={onClose}>
    <div className="profile-summary"><span>Phone</span><strong>{staff.phone || "—"}</strong><span>Daily salary</span><strong>{money(staff.dailySalary)}</strong><span>Joining date</span><strong>{dateLabel(staff.joiningDate)}</strong><span>Status</span><StatusPill value={staff.status} /></div>
    {error && <div className="form-error"><CircleAlert size={15} />{error}</div>}
    {!profile && !error && <div className="modal-empty"><div className="loader" /></div>}
    {profile && <><h3 className="profile-section-title">Daily salary records</h3><div className="profile-record-list">{profile.records.slice(0, 30).map((record) => <div className="profile-record" key={record.recordId}><span>{dateLabel(record.workingDate)}</span><span>{money(record.salaryAmount)}</span><StatusPill value={record.status} /><small>Remaining {money(record.remainingAmount)}</small></div>)}</div><h3 className="profile-section-title">Recent payments</h3><div className="profile-record-list">{profile.payments.slice(0, 20).map((payment) => <div className="profile-record" key={payment.id}><span>{dateLabel(payment.paymentDate)}</span><span>{money(payment.amount)}</span><StatusPill value={payment.status} /><button className="receipt-button" onClick={() => onReceipt(payment)} title="Print receipt"><Printer size={15} /></button></div>)}</div></>}
  </Modal>;
}

function BackupAuditPage({ onError, onNotify, onRestore, refreshKey }) {
  const [backups, setBackups] = useState([]);
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reloadCounter, setReloadCounter] = useState(0);
  useEffect(() => {
    let active = true;
    Promise.all([api("/api/backups"), api("/api/audit")])
      .then(([backupResult, auditResult]) => {
        if (!active) return;
        setBackups(backupResult.backups);
        setAudit(auditResult.audit);
      })
      .catch(onError)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshKey, reloadCounter]);
  const createBackup = async () => {
    try {
      const result = await api("/api/backups", { method: "POST", body: "{}" });
      onNotify(`Backup saved: ${result.backup.fileName}`);
      setReloadCounter((value) => value + 1);
    } catch (problem) { onError(problem); }
  };
  return <>
    <PageHeading eyebrow="LOCAL DATA PROTECTION" title="Backups & audit" description="Create and restore local SQLite backups. Administrative corrections and payment actions remain in the audit history." action={<button className="button button-dark" onClick={createBackup}><ArrowDownToLine size={16} /> Create backup</button>} />
    <div className="panel listing-panel backup-panel"><div className="panel-heading inside-panel-heading"><div><div className="eyebrow">D: DRIVE</div><h2>Database backups</h2></div><span className="record-count">D:\ST_GOLD_COVERING\backups</span></div>
      {loading ? <div className="empty-state"><div className="loader" /></div> : backups.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>BACKUP FILE</th><th>CREATED</th><th>SIZE</th><th /></tr></thead><tbody>{backups.map((backup) => <tr key={backup.fileName}><td className="table-money">{backup.fileName}</td><td>{new Date(backup.createdAt).toLocaleString("en-IN")}</td><td>{formatBytes(backup.size)}</td><td><button className="button button-small button-outline" onClick={() => onRestore(backup)}>Restore</button></td></tr>)}</tbody></table></div> : <EmptyState title="No backups yet" detail="Create a manual backup now. Automatic backups run every 24 hours while the app is running." />}
    </div>
    <ChangePasswordForm onError={onError} onNotify={onNotify} />
    <div className="panel listing-panel backup-panel"><div className="panel-heading inside-panel-heading"><div><div className="eyebrow">PERMANENT RECORD</div><h2>Administrator audit history</h2></div><span className="record-count">{audit.length} events</span></div>
      {audit.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>TIME</th><th>ACTION</th><th>RECORD</th><th>DETAILS</th><th>ADMINISTRATOR</th></tr></thead><tbody>{audit.map((item) => <tr key={item.id}><td>{new Date(item.createdAt).toLocaleString("en-IN")}</td><td>{item.action.replaceAll("_", " ")}</td><td>{item.entityType} · {item.entityId}</td><td>{JSON.stringify(item.details)}</td><td>{item.adminName}</td></tr>)}</tbody></table></div> : <EmptyState title="No audit events" detail="Administrator actions will be recorded here." />}
    </div>
  </>;
}

function ChangePasswordForm({ onError, onNotify }) {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api("/api/admin/change-password", { method: "POST", body: JSON.stringify(form) });
      setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      onNotify("Administrator password changed.");
    } catch (problem) { onError(problem); }
    finally { setSaving(false); }
  };
  return <section className="panel password-panel"><div className="panel-heading"><div><div className="eyebrow">ADMINISTRATOR SECURITY</div><h2>Change password</h2></div></div>
    <form className="form-grid password-form" onSubmit={submit}>
      <label className="field"><span>Current password <b>*</b></span><input required type="password" autoComplete="current-password" value={form.currentPassword} onChange={(event) => setForm((current) => ({ ...current, currentPassword: event.target.value }))} /></label>
      <label className="field"><span>New password <b>*</b></span><input required minLength="12" maxLength="200" type="password" autoComplete="new-password" value={form.newPassword} onChange={(event) => setForm((current) => ({ ...current, newPassword: event.target.value }))} /></label>
      <label className="field"><span>Confirm new password <b>*</b></span><input required minLength="12" maxLength="200" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={(event) => setForm((current) => ({ ...current, confirmPassword: event.target.value }))} /></label>
      <div className="modal-actions"><button className="button button-dark" disabled={saving}>{saving ? "Saving…" : "Change password"}</button></div>
    </form>
  </section>;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function RestoreModal({ backup, onClose, onSubmit }) {
  const [form, setForm] = useState({ confirmation: "", adminPassword: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try { await onSubmit(form); } catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  };
  return <Modal title="Restore database backup" description="A safety backup is created before restoring. This replaces current business records with the selected snapshot." onClose={onClose}>
    <form className="form-grid" onSubmit={submit}>
      <div className="balance-callout full-field"><span>Selected backup</span><strong>{backup.fileName}</strong></div>
      <label className="field full-field"><span>Type RESTORE to confirm <b>*</b></span><input required value={form.confirmation} onChange={(event) => setForm((current) => ({ ...current, confirmation: event.target.value }))} /></label>
      <label className="field full-field"><span>Administrator password <b>*</b></span><input required type="password" autoComplete="current-password" value={form.adminPassword} onChange={(event) => setForm((current) => ({ ...current, adminPassword: event.target.value }))} /></label>
      {error && <div className="form-error full-field"><CircleAlert size={15} />{error}</div>}
      <div className="modal-actions full-field"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving}>{saving ? "Restoring…" : "Restore backup"}</button></div>
    </form>
  </Modal>;
}

function Modal({ title, description, children, onClose }) {
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-heading"><div><div className="eyebrow">ST GOLD COVERING</div><h2 id="modal-title">{title}</h2><p>{description}</p></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>{children}</section></div>;
}

createRoot(document.getElementById("root")).render(<React.StrictMode><App /></React.StrictMode>);
