# ST GOLD COVERING – Daily Staff Salary Management

An offline-capable, staff-salary-only application. React provides the dashboard, Express controls all database access, and SQLite stores the records at:

```text
D:\ST_GOLD_COVERING\data\salary.db
```

The app does not use cloud storage or an external database. If the D: drive is missing or not writable, it shows an error and does not save records elsewhere. It keeps the original company logo and gold/cream design.

## Requirements

- Windows 10 or 11 with the D: drive available and writable.
- Node.js 24 LTS or newer and npm.
- VS Code.

SQLite is provided by Node.js; no separate database server is needed. Internet is not needed to use the app after project dependencies have been installed.

## Run in VS Code

1. Open this existing project folder in VS Code.
2. Open **Terminal → New Terminal** and run:

   ```powershell
   node --version
   npm --version
   npm install
   npm run dev
   ```

3. Keep the terminal open and open **http://localhost:5173** in your browser. The backend runs locally at port 4000.
4. On first run, register the administrator with a name, email, password, and confirmation. Use at least 12 characters. The password is bcrypt-hashed in SQLite; registration then returns to sign-in. Log in using the registered email and password. Registration is disabled after the first administrator exists.

The checked-in `.env.example` contains optional local defaults. Copy it to `.env` only if you need to override the backend port or Node environment; never put passwords, tokens, or other secrets in the example file.

The backend automatically creates `D:\ST_GOLD_COVERING\data` and `salary.db` when the D: drive is available. If Windows reports a D: drive error, reconnect or repair that drive, then restart the app. Do not copy the database to another location and expect the app to use it.

To stop development mode, focus the VS Code terminal and press **Ctrl+C**.

## Production run

In the project terminal:

```powershell
npm run build
npm start
```

Open **http://localhost:4000**. Keep the process running while using the app. The server listens only on this computer (`127.0.0.1`); do not change it to a public network address.

## Daily salary workflow

1. Add staff under **Staff**. Set a default daily salary and joining date.
2. Under **Daily entries**, choose a date, staff member, and whether work was completed. For completed work, enter the salary for that day; it can differ from the staff member's default. An absent entry creates no salary payable.
3. Each staff member can have only one attendance/salary entry per date. To correct it, choose **Correct**, enter the administrator password and reason. Corrections are written to the audit history. If a day has posted payments, reverse them first before reducing or removing its salary.
4. Choose **Pay pending** or **Record payment**, select the specific workday record, and enter the amount, Cash/GPay method and payment date. Partial payments leave the remaining amount pending. A payment must not exceed the selected record's remaining balance.
5. **Pending daily salary** lists every unpaid workday separately. It stays there until fully settled; it is never cleared automatically.
6. **Today's payments** reports money paid on today's payment date, including amounts paid toward earlier workdays. The dashboard separately shows salary earned today, salary paid toward today's work, and total money paid today.
7. **Payment history** supports staff/date/method/status filters, Excel and PDF reports, printable individual receipts, and authorized reversals. Reversed payments remain visible and auditable.

All dates and daily dashboard calculations use Indian Standard Time.

## Local backups and restoration

- The app creates an automatic SQLite backup when it starts (when needed) and checks again every 24 hours while running.
- Use **Create database backup** in the footer or **Backups & audit → Create backup** for an immediate copy.
- Backups are stored at `D:\ST_GOLD_COVERING\backups`.
- To restore, open **Backups & audit**, choose a backup, type `RESTORE`, and re-enter the administrator password. The app creates a safety backup before restoring. Administrator accounts and the session signing secret are retained.
- Do not manually edit or rename the database or backup files. Keep an additional copy of important backups on a separate local drive for protection against drive failure.

## Validation commands

```powershell
npm test
npm run build
```

The tests cover daily salary/pending calculations, partial and full payments, attendance, database relationship constraints, backup/restore and persistence after closing and reopening SQLite.
