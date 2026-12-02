// SCRUM-29 review round 1: date range guard, label text, and Clear while filters are only typed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";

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

const dateInputs = (tree) => [...walk(tree)].filter((n) => n.type === "input" && n.props.type === "date");

test("each date bounds the other, so the browser blocks From after To before any request", async (t) => {
  t.after(() => delete globalThis.__R);
  const draft = { from: "2026-11-10", to: "2026-11-20", item: "", borrower: "" };
  const [from, to] = dateInputs(render(await loadPage(), { draft }));
  assert.equal(from.props.max, "2026-11-20");
  assert.equal(to.props.min, "2026-11-10");
  const [openFrom, openTo] = dateInputs(render(await loadPage()));
  assert.equal(openFrom.props.max, undefined, "no bound when the other date is empty");
  assert.equal(openTo.props.min, undefined);
});

test("both date fields have a label that names them on their own", async (t) => {
  t.after(() => delete globalThis.__R);
  const labels = [...walk(render(await loadPage()))].filter((n) => n.type === "label").map(text);
  assert.ok(labels.includes("Borrowed from") && labels.includes("Borrowed to"), labels.join(" | "));
});

test("Clear shows as soon as something is typed, even before Apply, and not for spaces only", async (t) => {
  t.after(() => delete globalThis.__R);
  const hasClear = (tree) => [...walk(tree)].some((n) => n.type === "button" && text(n) === "Clear");
  const empty = { from: "", to: "", item: "", borrower: "" };
  assert.equal(hasClear(render(await loadPage(), { search: empty, draft: { ...empty, borrower: "Dara" } })), true);
  assert.equal(hasClear(render(await loadPage(), { search: empty, draft: { ...empty, item: "   " } })), false);
});
