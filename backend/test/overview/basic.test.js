import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { seedTestAccounts, TEST_ACCOUNTS, TEST_PASSWORD } from "../../scripts/seed-dev.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const NOW = new Date("2026-11-20T02:00:00Z"); // 09:00 in Phnom Penh

async function start(t) {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.close();
  });
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, cookie, body) =>
    fetch(`${root}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = async (role) => {
    const email = TEST_ACCOUNTS.find((account) => account.role === role).email;
    const res = await call("POST", "/api/auth/login", undefined, { email, password: TEST_PASSWORD });
    assert.equal(res.status, 200, email);
    return res.headers.get("set-cookie").split(";")[0];
  };
  return { db, call, login };
}

async function seedOverview(db) {
  await seedTestAccounts(db);
  const students = await db.prepare("SELECT id, role FROM users WHERE role IN ('student', 'faculty') ORDER BY role").all();
  const student = students.find((row) => row.role === "student").id;
  const faculty = students.find((row) => row.role === "faculty").id;
  const ids = Object.fromEntries(
    (await db.prepare("SELECT id, name FROM equipment").all()).map((row) => [row.name, row.id]),
  );
  const insert = db.prepare(
    `INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, status, purpose)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const laptop = ids["Dell Latitude 5440 Laptop"];
  const projector = ids["Epson EB-X49 Projector"];
  const camera = ids["Canon EOS 250D Camera"];
  const microphone = ids["Rode Wireless GO II Microphone"];
  const arduino = ids["Arduino Uno Starter Kit"];
  const today = "2026-11-20";

  // The seed's demo loan is the overdue laptop; these rows add the other cards and the monthly ranking.
  await insert.run(projector, student, "2026-11-15", today, "approved", "DEMO: due today");
  await insert.run(projector, faculty, "2026-11-18", "2026-11-25", "approved", "Later return");
  await insert.run(projector, student, "2026-11-10", "2026-11-12", "returned", "Projector loan");
  await insert.run(projector, faculty, "2026-10-31", "2026-11-02", "returned", "Outside this month");
  await insert.run(laptop, faculty, "2026-11-11", "2026-11-15", "returned", "Second laptop loan");
  await insert.run(camera, student, "2026-11-12", "2026-11-14", "returned", "Camera loan");
  await insert.run(camera, faculty, "2026-11-14", "2026-11-16", "returned", "Second camera loan");
  await insert.run(microphone, student, "2026-11-13", "2026-11-15", "returned", "Microphone loan");
  await insert.run(arduino, faculty, "2026-11-14", "2026-11-16", "returned", "Arduino loan");
  await insert.run(camera, student, "2026-11-16", "2026-11-23", "pending", "Pending camera");
  await insert.run(arduino, faculty, "2026-11-16", "2026-11-23", "pending", "Pending Arduino");
  return ids;
}

test("the overview counts match the lists its cards link to", async (t) => {
  const { db, call, login } = await start(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const ids = await seedOverview(db);
  const admin = await login("admin");
  const student = await login("student");
  const faculty = await login("faculty");

  assert.equal((await call("GET", "/api/admin/overview")).status, 401);
  assert.equal((await call("GET", "/api/admin/overview", student)).status, 403);
  assert.equal((await call("GET", "/api/admin/overview", faculty)).status, 403);

  const response = await call("GET", "/api/admin/overview", admin);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json();
  assert.equal(data.today, "2026-11-20");
  assert.deepEqual(data.month, { key: "2026-11", start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(data.counts, { pending: 2, onLoan: 3, overdue: 1, dueToday: 1 });

  const list = async (path) => {
    const res = await call("GET", path, admin);
    assert.equal(res.status, 200, path);
    return (await res.json()).requests;
  };
  assert.equal((await list("/api/admin/borrow-requests?status=pending")).length, data.counts.pending);
  assert.equal((await list("/api/admin/borrow-requests?status=approved")).length, data.counts.onLoan);
  const overdue = await call("GET", "/api/admin/overdue", admin);
  assert.equal(((await overdue.json()).overdue).length, data.counts.overdue);
  assert.equal((await list("/api/admin/borrow-requests?status=approved&due=today")).length, data.counts.dueToday);
  const badDue = await call("GET", "/api/admin/borrow-requests?status=approved&due=tomorrow", admin);
  assert.equal(badDue.status, 400);
  assert.deepEqual(await badDue.json(), { error: "Due must be today." });

  assert.deepEqual(data.topItems, [
    { equipmentId: ids["Epson EB-X49 Projector"], equipmentName: "Epson EB-X49 Projector", loans: 3 },
    { equipmentId: ids["Dell Latitude 5440 Laptop"], equipmentName: "Dell Latitude 5440 Laptop", loans: 2 },
    { equipmentId: ids["Canon EOS 250D Camera"], equipmentName: "Canon EOS 250D Camera", loans: 2 },
    { equipmentId: ids["Rode Wireless GO II Microphone"], equipmentName: "Rode Wireless GO II Microphone", loans: 1 },
    { equipmentId: ids["Arduino Uno Starter Kit"], equipmentName: "Arduino Uno Starter Kit", loans: 1 },
  ]);
});

test("the ranking uses the Phnom Penh month, not the server's UTC day", async (t) => {
  const { db, call, login } = await start(t);
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T20:00:00Z") }); // 03:00 on 1 December in Cambodia
  await seedTestAccounts(db);
  const student = (await db.prepare("SELECT id FROM users WHERE role = 'student' LIMIT 1").get()).id;
  const item = (await db.prepare("SELECT id FROM equipment ORDER BY id LIMIT 1").get()).id;
  const insert = db.prepare(
    "INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, status) VALUES (?, ?, ?, ?, 'returned')",
  );
  await insert.run(item, student, "2026-11-30", "2026-12-02");
  await insert.run(item, student, "2026-12-01", "2026-12-03");
  const admin = await login("admin");
  const data = await (await call("GET", "/api/admin/overview", admin)).json();

  assert.equal(data.today, "2026-12-01");
  assert.deepEqual(data.month, { key: "2026-12", start: "2026-12-01", end: "2026-12-31" });
  assert.equal(data.topItems.length, 1);
  assert.equal(data.topItems[0].loans, 1);
});

let pageModule;
async function loadPage() {
  if (pageModule) return pageModule;
  const virtual = {
    react: `export const useCallback = (f) => f;
      export const useEffect = () => {};
      export const useState = (v) => {
        const slot = globalThis.__OV.slot++;
        if (!(slot in globalThis.__OV.state)) globalThis.__OV.state[slot] = v;
        return [globalThis.__OV.state[slot], () => {}];
      };`,
    "fake/jsx-runtime": `export const jsx = (type, props, key) => ({ type, props, key }); export const jsxs = jsx; export const Fragment = "f";`,
  };
  const fakes = {
    "^react-router-dom$": "export const Link = 'a';",
    "layouts/DashboardLayout[.]jsx$": "export default ({ children }) => children;",
    "auth/AuthUI[.]jsx$": "export const ErrorText = ({ children }) => children;",
    "equipment/cards[.]js$": "export const formatDate = (value) => value;",
    "components/Icons[.]jsx$": "export const AlertIcon = 0, CheckCircleIcon = 0, HistoryIcon = 0, RequestsIcon = 0;",
    "borrowRequests/overviewApi[.]js$": "export const getAdminOverview = async () => globalThis.__OV.data;",
  };
  const result = await build({
    entryPoints: [join(ROOT, "frontend/src/pages/AdminOverview.jsx")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    jsx: "automatic",
    jsxImportSource: "fake",
    define: { "import.meta.env.DEV": "false" },
    logLevel: "silent",
    plugins: [
      {
        name: "fakes",
        setup(b) {
          b.onResolve({ filter: /^react$|^fake\/jsx-runtime$/ }, (a) => ({ path: a.path, namespace: "v" }));
          for (const source of Object.keys(fakes)) {
            b.onResolve({ filter: new RegExp(source) }, () => ({ path: source, namespace: "v" }));
          }
          b.onLoad({ filter: /.*/, namespace: "v" }, (a) => ({ contents: virtual[a.path] ?? fakes[a.path], loader: "js" }));
        },
      },
    ],
  });
  pageModule = await import(`data:text/javascript,${encodeURIComponent(result.outputFiles[0].text)}`);
  return pageModule;
}

function* walk(node) {
  if (Array.isArray(node)) for (const child of node) yield* walk(child);
  else if (node && typeof node === "object") {
    yield node;
    yield* walk(node.props?.children);
  } else if (node != null) yield node;
}
const text = (node) => [...walk(node)].filter((part) => typeof part === "string" || typeof part === "number").join("");

test("the overview page links every count to its filtered list and sits behind RoleGate", async () => {
  const page = await loadPage();
  globalThis.__OV = {
    slot: 0,
    state: {
      0: {
        counts: { pending: 2, onLoan: 3, overdue: 1, dueToday: 1 },
        topItems: [{ equipmentId: 1, equipmentName: "Projector", loans: 3 }],
        today: "2026-11-20",
        month: { start: "2026-11-01", end: "2026-11-30" },
      },
      1: false,
      2: "",
    },
  };
  const tree = page.default();
  const links = [...walk(tree)].filter((node) => node.type === "a").map((node) => node.props.to);
  assert.deepEqual(links, [
    "/admin/requests?status=pending",
    "/admin/requests?status=approved",
    "/admin/overdue",
    "/admin/requests?status=approved&due=today",
  ]);
  const body = text(tree);
  for (const value of ["Pending requests", "Items on loan", "Overdue loans", "Due today", "3 loans", "2026-11-01"]) {
    assert.ok(body.includes(value), `${value} is missing`);
  }

  const app = readFileSync(new URL("../../../frontend/src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /path="\/admin\/overview" element=\{<RoleGate roles=\{\["admin"\]\}/);
  const css = readFileSync(new URL("../../../frontend/src/dashboard.css", import.meta.url), "utf8");
  assert.match(css, /\.dash-overview-stats \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.dash-stat \{ min-width: 0; \}/);
  assert.match(css, /\.dash-top-name \{ flex: 1; min-width: 0;/);
});
