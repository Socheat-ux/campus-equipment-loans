// SCRUM-29: the admin history report page. Filters, the All tab and a CSV link that carries exactly the list's filters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

// --- the page, bundled with a tiny fake React (pattern from admin-requests/own-approval.test.js) ---
let pageModule;
async function loadPage() {
  if (pageModule) return pageModule;
  const virtual = {
    react: `export const useCallback = (f) => f;
      export const useEffect = () => {};
      export const useState = (v) => {
        const slot = globalThis.__R.slot++;
        if (!(slot in globalThis.__R.state)) globalThis.__R.state[slot] = v;
        return [globalThis.__R.state[slot], () => {}];
      };`,
    "fake/jsx-runtime": `export const jsx = (type, props, key) => ({ type, props, key }); export const jsxs = jsx; export const Fragment = "f";`,
  };
  const fakes = {
    "layouts/DashboardLayout[.]jsx$": "export default ({ children }) => children;",
    "components/equipment/Toast[.]jsx$": "export default () => null;",
    "auth/AuthUI[.]jsx$": "export const ErrorText = ({ children }) => children;",
    "borrowRequests/adminApi[.]js$":
      "export const approveBorrowRequest = 0, cancelBorrowRequestAdmin = 0, listAdminBorrowRequests = 0, rejectBorrowRequest = 0, returnBorrowRequest = 0;",
  };
  const result = await build({
    entryPoints: [join(ROOT, "frontend/src/pages/AdminBorrowRequests.jsx")],
    bundle: true, write: false, format: "esm", platform: "neutral", jsx: "automatic", jsxImportSource: "fake", logLevel: "silent",
    plugins: [{
      name: "fakes",
      setup(b) {
        b.onResolve({ filter: /^react$|^fake\/jsx-runtime$/ }, (a) => ({ path: a.path, namespace: "v" }));
        for (const source of Object.keys(fakes)) b.onResolve({ filter: new RegExp(source) }, () => ({ path: source, namespace: "v" }));
        b.onLoad({ filter: /.*/, namespace: "v" }, (a) => ({ contents: virtual[a.path] ?? fakes[a.path], loader: "js" }));
      },
    }],
  });
  pageModule = await import(`data:text/javascript,${encodeURIComponent(result.outputFiles[0].text)}`);
  return pageModule;
}

function* walk(node) {
  if (Array.isArray(node)) for (const child of node) yield* walk(child);
  else if (node && typeof node === "object") { yield node; yield* walk(node.props?.children); }
  else if (node != null) yield node;
}
const text = (node) => [...walk(node)].filter((n) => typeof n === "string" || typeof n === "number").join("");
const COUNTS = { pending: 2, approved: 3, returned: 4, rejected: 1, cancelled: 5, dueToday: 1 };

// useState order: 0 filter, 1 data, 2 loading, ..., 17 search, 18 draft (the two new slots are last on purpose).
function render(page, { filter = { status: "pending", due: "" }, requests = [], search, draft } = {}) {
  const empty = { from: "", to: "", item: "", borrower: "" };
  globalThis.__R = { slot: 0, state: { 0: filter, 1: { requests, counts: COUNTS, today: "2026-12-02", viewerId: 1 }, 2: false, 17: search ?? empty, 18: draft ?? search ?? empty } };
  return page.default();
}
const csvLink = (tree) => [...walk(tree)].find((n) => n.type === "a" && "download" in (n.props ?? {}));

test("the All pill counts every status once, without the due-today subset", async (t) => {
  t.after(() => delete globalThis.__R);
  const tree = render(await loadPage());
  const pills = [...walk(tree)].filter((n) => n.type === "button" && /dash-filter-pill/.test(n.props.className ?? ""));
  const all = pills.find((p) => text(p).startsWith("All"));
  assert.ok(all, "an All pill exists");
  assert.equal(text(all), "All15");
  assert.equal(pills.at(-1), all, "All is the last pill, so existing pills keep their places");
});

test("the CSV link carries the tab and the trimmed applied filters, and nothing that was only typed", async (t) => {
  t.after(() => delete globalThis.__R);
  const page = await loadPage();
  const search = { from: "2026-11-01", to: "2026-11-30", item: "  Epson  ", borrower: "" };
  const href = csvLink(render(page, { filter: { status: "all", due: "" }, search, draft: { ...search, borrower: "typed only" } })).props.href;
  const url = new URL(href, "https://x.test");
  assert.equal(url.pathname, "/api/admin/borrow-requests/export.csv");
  assert.deepEqual(Object.fromEntries(url.searchParams), { status: "all", from: "2026-11-01", to: "2026-11-30", item: "Epson" });
});

test("the CSV link on the Due today tab asks for approved loans due today, like the list does", async (t) => {
  t.after(() => delete globalThis.__R);
  const href = csvLink(render(await loadPage(), { filter: { status: "dueToday", due: "today" } })).props.href;
  assert.deepEqual(Object.fromEntries(new URL(href, "https://x.test").searchParams), { status: "approved", due: "today" });
});

test("search text with & # % _ and spaces cannot inject another parameter into the CSV link", async (t) => {
  t.after(() => delete globalThis.__R);
  const nasty = "a&status=pending#x 50%_";
  const href = csvLink(render(await loadPage(), { filter: { status: "returned", due: "" }, search: { from: "", to: "", item: nasty, borrower: "" } })).props.href;
  const params = new URL(href, "https://x.test").searchParams;
  assert.deepEqual(params.getAll("status"), ["returned"]);
  assert.equal(params.get("item"), nasty);
});

test("with filters applied and no rows, the page says nothing matches and offers Clear", async (t) => {
  t.after(() => delete globalThis.__R);
  const tree = render(await loadPage(), { search: { from: "", to: "", item: "zzz", borrower: "" } });
  assert.match(text(tree), /No requests match these filters\./);
  assert.ok([...walk(tree)].some((n) => n.type === "button" && text(n) === "Clear"));
  const plain = render(await loadPage());
  assert.ok(![...walk(plain)].some((n) => n.type === "button" && text(n) === "Clear"), "no Clear without filters");
});

test("finished rows on the All tab show their status instead of an empty actions cell", async (t) => {
  t.after(() => delete globalThis.__R);
  const row = { id: 9, requesterName: "Sok Dara", equipmentName: "Camera", borrowDate: "2026-11-01", returnDate: "2026-11-08", stock: 1, total: 1, status: "returned", userId: 2 };
  const tree = render(await loadPage(), { filter: { status: "all", due: "" }, requests: [row] });
  const cells = [...walk(tree)].filter((n) => n.type === "td");
  assert.equal(text(cells.at(-1)), "Returned");
});

// --- the API helper the page uses ---
test("listAdminBorrowRequests sends trimmed filters, no trailing slash, and keeps the old two-argument call", async (t) => {
  const urls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { urls.push(url); return new Response(JSON.stringify({ requests: [], counts: {} }), { status: 200 }); };
  t.after(() => { globalThis.fetch = realFetch; });
  const { listAdminBorrowRequests } = await import("../../../frontend/src/borrowRequests/adminApi.js");
  await listAdminBorrowRequests("returned");
  await listAdminBorrowRequests("approved", "today", { from: "", to: " 2026-12-01 ", item: "  ", borrower: "Dara" });
  assert.equal(urls[0], "/api/admin/borrow-requests?status=returned");
  assert.equal(urls[1], "/api/admin/borrow-requests?status=approved&due=today&to=2026-12-01&borrower=Dara");
});

// --- end to end: the CSV for a filter has exactly the rows the list shows for it ---
test("for combined filters the CSV holds exactly the list's request ids, and a bad range is refused by both", async (t) => {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await db.close?.(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const { hashPassword } = await import("../../routes/auth.js");
  const hash = await hashPassword("goodpass1");
  const user = async (email, name, role) =>
    (await db.prepare("INSERT INTO users (email, full_name, role, password_hash) VALUES (?, ?, ?, ?) RETURNING id").get(email, name, role, hash)).id;
  await user("chan.sokha@cadt.edu.kh", "Chan Sokha", "admin");
  const dara = await user("sok.dara@student.cadt.edu.kh", "Sok Dara", "student");
  const nita = await user("keo.nita@student.cadt.edu.kh", "Keo Nita", "student");
  const item = async (name, asset) =>
    (await db.prepare("INSERT INTO equipment (name, category, asset_id, location, quantity, available) VALUES (?, 'Camera', ?, 'Main store', 5, 5) RETURNING id").get(name, asset)).id;
  const cam = await item("Canon EOS 250D", "CG-0004");
  const pro = await item("Epson EB-X49", "CG-0010");
  const add = (userId, equipmentId, date, status) =>
    db.prepare("INSERT INTO borrow_requests (user_id, equipment_id, borrow_date, return_date, purpose, status) VALUES (?, ?, ?, ?, '', ?)").run(userId, equipmentId, date, date, status);
  await add(dara, cam, "2026-11-03", "returned");
  await add(dara, pro, "2026-11-10", "approved");
  await add(nita, cam, "2026-11-12", "returned");
  await add(dara, cam, "2026-12-01", "pending");
  await add(dara, cam, "2026-10-30", "rejected");

  const login = await fetch(`${root}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "chan.sokha@cadt.edu.kh", password: "goodpass1" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const query = "status=all&from=2026-11-01&to=2026-11-30&item=canon&borrower=DARA";
  const list = await (await fetch(`${root}/api/admin/borrow-requests?${query}`, { headers: { cookie } })).json();
  const csv = await (await fetch(`${root}/api/admin/borrow-requests/export.csv?${query}`, { headers: { cookie } })).text();
  const listIds = list.requests.map((r) => r.id).sort();
  const csvIds = csv.trim().split(/\r?\n/).slice(1).map((line) => Number(line.split(",")[0].replace(/"/g, ""))).sort();
  assert.equal(listIds.length, 1, "only Dara's November Canon loan matches all four filters");
  assert.deepEqual(csvIds, listIds);

  const bad = "status=all&from=2026-12-01&to=2026-11-01";
  assert.equal((await fetch(`${root}/api/admin/borrow-requests?${bad}`, { headers: { cookie } })).status, 400);
  assert.equal((await fetch(`${root}/api/admin/borrow-requests/export.csv?${bad}`, { headers: { cookie } })).status, 400);
});
