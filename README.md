# Campus Equipment Borrowing and Return Management System

A web system for borrowing and returning CADT equipment. Students and faculty sign in with their CADT email, browse equipment and send requests. Administrators approve requests and record returns.

## Live site

https://campus-equipment-loans.vercel.app

Vercel serves the pages and forwards every `/api` call to the API on Render (https://campus-equipment-loans-iwex.onrender.com). Render's free plan sleeps when nobody uses it, so the first page load after a quiet period can take about 20 seconds. The demo log-ins are in the LMS upload, not in this repository.

## Sign in rules

- Students use `LastName.FirstName@student.cadt.edu.kh`, faculty use an address ending in `@cadt.edu.kh`.
- The role and the full name come from the email. `hong.bonsak@student.cadt.edu.kh` becomes "Hong Bonsak", in Southeast Asian order.
- Administrators are not created at signup. An existing administrator assigns that role later at `/users`.

## Run it

You need Node 22.16 or newer and npm, which comes with Node. Check with `node --version`. No database to install: without a `DATABASE_URL` the app keeps its data in a local folder (`data/pgdata`).

Run every command from the repo root, in this order, the first time:

1. `npm install`
2. Optional: copy `.env.example` to `.env` (`cp .env.example .env` in Git Bash, `copy .env.example .env` in PowerShell or cmd). The defaults already work locally. Leave `DATABASE_URL` unset: if it is set, the app reads and writes that database instead of the local folder.
3. `npm run seed:test` creates the test accounts and a few sample items.
4. `npm run dev:all` starts the API on http://localhost:3000 and the app on http://localhost:5173.
5. Open http://localhost:5173 and sign in as `test.admin@cadt.edu.kh` with the password `testpass123`. The student and faculty accounts are listed below.

The API prints a "WARNING: NODE_ENV is not production" line when it starts. That is expected on your own machine. Ctrl+C stops both servers. To run them in two terminals instead, use `npm run dev:server` and `npm run dev`. Running only `npm run dev` shows the page, but sign in and every other request fail and the terminal prints `ECONNREFUSED`, because the API is not running.

Run the tests with `npm test`. It takes a few minutes. For a single-process build, run `npm run build` and then `npm start`, which serves the app and the API on port 3000.

`npm run seed:test` creates one account per role in the local database (`PGDATA_DIR`, default `data/pgdata`; the script reads `.env` too), all with the password `testpass123`: `test.student@student.cadt.edu.kh` (student), `test.faculty@cadt.edu.kh` (faculty) and `test.admin@cadt.edu.kh` (administrator). Running it again resets them. The local folder belongs to one process at a time: stop `npm run dev:server` before `npm run seed:test`, `npm run seed:demo`, `npm run copy-db` or the promote command below, or they stop with a message that the folder is in use. It adds sample equipment only when the catalogue is empty and creates one marked overdue loan for the admin demo. It refuses to run when `NODE_ENV=production` or when `DATABASE_URL` is set, because the password is public. To seed a remote database on purpose, run `npm run seed:test -- --remote`.

`npm run seed:demo` loads the demo data for screenshots and the presentation: two administrators, two faculty, five students, ten items and requests in every state (pending, on loan, due today, overdue, rejected, cancelled, and returned in each of the four inspection conditions). Every demo account uses the password in `DEMO_PASSWORD`, which you set in `.env` and never commit. It empties the database and loads the same data again, so it only runs when every account is a test account or a demo account that `DEMO_PASSWORD` opens; otherwise it stops, lists the blocking emails and changes nothing. That keeps a real person who happens to have a demo name from being wiped. It refuses `NODE_ENV=production`, and like `seed:test` it needs `--remote` when `DATABASE_URL` is set. To load the live database, run `npm run seed:demo -- --remote`. Dates count from the day you run it (a loan is due seven days after it starts), so run it on the morning of the demo, or the due today and overdue examples will have moved. Loading signs everyone out, so log in again afterwards. If it stops on blocking emails, use the `DEMO_PASSWORD` of the last run, or delete the listed accounts (for the live database in the Supabase SQL editor, for the local copy by deleting the `PGDATA_DIR` folder). If it says the site was busy, run it again. Do a trial run the day before, so a blocker shows up before the demo.

Settings are environment variables, listed in `.env.example`: `PORT`, `NODE_ENV`, `DATABASE_URL`, `DATABASE_CA`, `PGDATA_DIR` and `TRUST_PROXY`. `dev:server`, `dev:all`, `start`, `seed:test` and `seed:demo` read a `.env` file when there is one; variables already set in the shell or on the host win. Use `NODE_ENV=development` for local work (as in `.env.example`) and `NODE_ENV=production` on the deployed server, where it marks the session cookie Secure and stops `seed:test`. `npm run build` ignores `.env` and the shell NODE_ENV, so the site is always built with production React. On a host that sets `NODE_ENV=production` before installing, npm skips devDependencies (vite is one), so install with `npm ci --include=dev` before `npm run build`. Set `TRUST_PROXY=1` only behind a proxy you control.

## Database

The app uses Postgres. In production (Supabase) set `DATABASE_URL`; with `NODE_ENV=production` the server will not start without it. Use the Supabase pooler connection string (Session or Transaction pooler, from Connect in the dashboard), not the direct `db.<ref>.supabase.co` host: the Supabase docs say the direct host needs IPv6. If the database password contains `?`, `#`, `@`, `/` or `%`, percent-encode those characters in the URL (for example `@` becomes `%40`). A `DATABASE_URL` that does not start with `postgres://` or `postgresql://` is refused by every command. Connections to any host other than localhost use TLS. Set `DATABASE_CA` to the server's CA certificate (PEM text) to verify the server; without it the connection is encrypted but the server is not verified. Without `DATABASE_URL` the app runs on PGlite, a Postgres inside the process, stored in `PGDATA_DIR` (default `data/pgdata`), and tests use it in memory. `DB_PATH` and the SQLite file are retired. Never put the real `DATABASE_URL` in a committed file such as `.env.example`; keep it in your own `.env` or on the host.

To move the data of the old SQLite version, copy `app.db` somewhere safe and run `npm run copy-db -- <path to a copy of the old app.db>`. It writes into `DATABASE_URL` (or the local PGlite folder) and keeps ids, but only into an empty database. If any of the five tables already has rows, it inserts nothing, so a login that was ended or an item that was deleted never comes back. It then only checks the file: for each table it reports how many rows are present and equal, missing in the target or different. It succeeds, changing nothing, when every row is present and equal (for example a repeat run right after the copy), and otherwise stops with an error and a non-zero exit code.

## Folders

- `frontend/`: the React app (`src/` and `index.html`). `vite.config.js` stays at the root and points Vite at this folder.
- `backend/`: the Express API. `index.js` starts it, `app.js` mounts the routers and `db.js` opens the database. Routers are in `routes/`, the seed and copy scripts in `scripts/`, the reminder job in `jobs/`, email in `email/` and the tests in `test/`, one folder per feature.
- `shared/rules.js`: validation rules that both the forms and the API use.
- The root keeps `package.json`, `.env`, `data/` (the local PGlite database) and the build output `dist/`. Run every npm command from the root.

## Equipment and administrators

Administrators manage equipment at `/equipment/new` and `/equipment/:id/edit`, and view accounts and change their roles at `/users`. The catalogue at `/` is public. The dashboard at `/dashboard` is for administrators only: it lists the equipment with search and filters, and each row has Edit and Delete. Delete asks for confirmation first. Students and faculty who open `/dashboard` see a "not allowed" page. The API is mounted at `/api/equipment`: `GET` is public so visitors can browse the catalogue, while add, edit and delete use `requireAdmin(db)`, so students and faculty get `403`. `DELETE /api/equipment/:id` answers `204`, `404` for an unknown id, and `409` when the item already has borrow requests, so an item with history cannot be deleted.

## Users and roles

The Users page at `/users` (also reachable from the Users item in the dashboard sidebar) lists accounts and marks each one with its role. Each row has a menu with Change Role, which opens a dialog to pick Student, Faculty or Administrator. Promoting an account to administrator asks for a second confirmation. The page calls `GET /api/users` and `PATCH /api/users/:id/role`, which use `requireAdmin(db)`: guests get `401`, students and faculty get `403`, and the response never includes password hashes.

Student and faculty roles come from the email address at signup. After that, an administrator can change any account's role on the Users page. `PATCH /api/users/:id/role` takes a JSON body such as `{ "role": "admin" }`, accepts only `student`, `faculty` and `admin` (`400` otherwise), answers `404` for an unknown id and `415` for a non-JSON write, refuses with `409` to demote the last administrator, and takes effect on that user's next request.
Administrators are not created at signup. To create the very first one, when there is no administrator yet to open the Users page, promote an existing account directly in the database:

```
node --env-file-if-exists=.env --input-type=module -e 'import { openDb } from "./backend/db.js"; const db = await openDb(process.env.DATABASE_URL || process.env.PGDATA_DIR || "data/pgdata"); await db.prepare("UPDATE users SET role = ? WHERE email = ?").run("admin", "lastname.firstname@cadt.edu.kh"); await db.close();'
```

## Borrow requests

Students and faculty start a request from the catalogue button at `/requests/new?equipmentId=<id>`, or from the "My requests" link in the header. The form picks a borrow date from today up to `BORROW_MAX_ADVANCE_DAYS` (seven) days ahead; the return date is always seven days later, calculated by the shared rules in `shared/rules.js`, so a return date sent by the browser is ignored. A new request is `pending` and does not change the item's stock. The caller sees their requests at `/requests` and the submitted request at `/requests/:id/confirmation`. They can cancel a pending request of their own from My requests; the page asks for confirmation before it is cancelled.

The API is mounted at `/api/borrow-requests`: `GET /` lists the caller's requests, `GET /:id` returns one of their own, and `POST /` accepts `{ "equipmentId": 1, "borrowDate": "YYYY-MM-DD", "purpose": "Final year project" }` (`purpose` is optional). Students and faculty can use these routes; signed-out visitors get `401` and administrators get `403`. Submitting saves the request and `request_submitted` notifications for the borrower and every administrator in one transaction. An administrator's bell also backfills notices for older requests that were saved before their account existed, ordered by request date, without creating duplicates. Approval sets the due date to seven days after the requested borrow date. Admins record returns from the approved requests list; the app saves the actual return time and restores the equipment stock.

Administrators can view overdue approved loans at `/admin/overdue` in the dashboard or through `/api/admin/overdue`. A loan is overdue when its stored return date is before the server's current calendar date; pending, rejected and returned requests are excluded. Borrowers see their due date and remaining or overdue days under My Requests. When the notification bell checks for updates, it creates a reminder for approved loans due the next day. The local test seed adds a clearly marked sample loan so the overdue page has a demo row.
Students and faculty can cancel their own pending requests through `POST /api/borrow-requests/:id/cancel`; administrators can cancel approved requests through their admin request page. Cancelling an approved loan restores its equipment stock. A rejected request is already closed and cannot be cancelled, so its reason stays visible in My requests. The admin page also lets staff record actual returns, which saves the return time and restores stock.

## Overview

Administrators have a single summary page at `/admin/overview`, behind the same `RoleGate` as the other admin pages. It shows pending requests, approved loans still out, overdue loans and loans due today; each number links to the list with that filter applied (`/admin/requests?status=pending`, `?status=approved`, `/admin/overdue` and `?status=approved&due=today`). The borrow-request list reads those query parameters, so a card opens on the matching rows.

The page calls `GET /api/admin/overview`, which `requireAdmin(db)` protects: guests get `401`, students and faculty get `403`. It returns `counts` (`pending`, `onLoan`, `overdue`, `dueToday`), `today`, the Phnom Penh `month` range and `topItems`: the five most borrowed items in that calendar month with their loan counts. Only approved and returned requests count as loans, and the month boundaries use `Asia/Phnom_Penh`, so the report follows the reader's calendar even when the server runs in another zone.

## Add to it

- Protect an API route with `requireAuth(db)` (any signed-in user) or `requireRole(db, "admin")` (only those roles; `requireRole(db, "student", "faculty")` works too) from `backend/routes/auth.js`. Both answer 401 without a session, `requireRole` answers 403 for other roles, and both set `req.user` to `{ id, email, fullName, role }`. A misspelt role name stops the server at startup. `requireAdmin(db)` is the same as `requireRole(db, "admin")`.
- List every new API route in `ROUTES` in `backend/test/roles/basic.test.js` with who may use it. The test fails until you do, and then checks the route answers 401 and 403 to the right people.
- Share validation between the form and the server by adding it to `shared/rules.js`, as `equipmentInput` does.
- Mount new routers in `backend/app.js`, above the `/api` not-found handler.
- Wrap signed-in dashboard pages in `DashboardLayout` from `frontend/src/layouts/DashboardLayout.jsx`. It brings the sidebar, the top bar and log out. Add the route in `frontend/src/App.jsx` inside `<RoleGate roles={["admin"]}>` (only those roles; list all three roles for any signed-in user). `<Gate>` is only for the log in and sign up pages, which signed-in users skip. With `RoleGate`, a signed-out visitor goes to the login page and comes back after signing in, and a signed-in user with another role sees a "not allowed" page. The browser check only decides what to show, so protect the matching API routes with `requireRole` too.
- Put tests in the feature folder under `backend/test/` with a `.test.js` name, so `npm test` finds them.
- Send a user a notification with `notify(db, { userId, type, message, reason })` from `backend/routes/notifications.js`. A rejection needs a `reason`; a `reason` passed with an approval is ignored. The `message` can be up to 300 characters (`MESSAGE_MAX`) and the `reason` up to 500 (`REASON_MAX`). A too-long or empty `message` or `reason` makes `notify` throw, so the caller should check the administrator's reason first and answer 400. Call it inside `withTransaction(db, () => { ... })` from `backend/db.js` (it throws a `TypeError` outside one), together with the change it reports, so both are saved or neither is. The function you pass must not be `async`. New kinds of notification go in `NOTIFICATION_TYPES`.

## Roles

There are three roles: `student`, `faculty` and `admin` (listed in `ROLES` in `shared/rules.js`). Students and faculty use the catalogue and their own `/requests` pages. Only administrators can open `/dashboard`, `/admin/overview`, `/users`, `/equipment/new` and `/equipment/:id/edit`, and only they see the Dashboard link. The others get a "not allowed" page with a way back to the catalogue. An administrator changes a role on the Users page; `ROLES` in `shared/rules.js` is the shared list of allowed values.

## Notifications

Signed-in users see a bell in the catalogue header and the dashboard top bar. It checks for new notifications every 30 seconds, shows the unread count, and marks the shown notifications as read when opened. The API is `GET /api/notifications` (the caller's 50 newest, plus the unread count), `POST /api/notifications/read` with `{ "ids": [1, 2] }`, `{ "all": true }` or `{ "all": true, "upTo": 42 }`, `POST /api/notifications/:id/read` for one notice and `POST /api/notifications/read-all` for every notice. `upTo` (a positive integer) limits "all" to notifications with `id <= upTo`, so the bell can mark everything it has shown without touching a notice that arrived after the last check. Any other body gets a 400, so a typo never marks everything read.

## Known limits

Email ownership is not verified at signup yet. The rate limiter is in memory, and the local PGlite folder is for development only, so a host with a temporary disk needs `DATABASE_URL`.
