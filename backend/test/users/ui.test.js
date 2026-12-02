// No DOM library: the real UsersPage.jsx is bundled with tiny React/module fakes, then the tree is inspected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const ROWS = [
  { id: 1, email: "sok.dara@student.cadt.edu.kh", fullName: "Sok Dara", role: "student", createdAt: "2026-01-02 10:00:00" },
  { id: 2, email: "chan.nita@cadt.edu.kh", fullName: "Chan Nita", role: "admin", createdAt: "2026-01-01 10:00:00" },
  { id: 3, email: "keo.bopha@cadt.edu.kh", fullName: "Keo Bopha", role: "faculty", createdAt: "2025-12-28 10:00:00" },
];

let pageModule;
async function loadPage() {
  if (pageModule) return pageModule;
  const virtual = {
    react: `export const useCallback = (f) => f;
      export const useEffect = () => {};
      export const useId = () => "fake-id";
      export const useMemo = (f) => f();
      export const useRef = (v) => {
        const slot = globalThis.__U.refSlot++;
        if (!(slot in globalThis.__U.refs)) globalThis.__U.refs[slot] = { current: v };
        return globalThis.__U.refs[slot];
      };
      export const useState = (v) => {
        const slot = globalThis.__U.slot++;
        if (!(slot in globalThis.__U.state)) globalThis.__U.state[slot] = globalThis.__U.init?.[slot] ?? v;
        const set = (next) => { globalThis.__U.state[slot] = typeof next === "function" ? next(globalThis.__U.state[slot]) : next; };
        return [globalThis.__U.state[slot], set];
      };`,
    "fake/jsx-runtime": `export const jsx = (type, props, key) => ({ type, props, key }); export const jsxs = jsx; export const Fragment = "f";`,
  };
  const fakes = {
    "AuthContext[.]jsx$": "export const useAuth = () => globalThis.__U.auth;",
    "layouts/DashboardLayout[.]jsx$": "export default ({ children }) => children;",
    "components/Icons[.]jsx$": `export const SearchIcon = () => null, UsersIcon = () => null,
      AlertIcon = () => null, CheckCircleIcon = () => null, CloseIcon = () => null;`,
    // ErrorText's file also holds AuthShell, whose BrandLogo links home; the page never renders it.
    "^react-router-dom$": "export const Link = () => null;",
    "users/api[.]js$": `export const listUsers = async () => globalThis.__U.rows;
      export const setUserRole = (...args) => globalThis.__U.setUserRole(...args);`,
  };
  const result = await build({
    entryPoints: [join(ROOT, "frontend/src/pages/UsersPage.jsx")],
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

function setup(page, overrides = {}) {
  const rows = ROWS.map((row) => ({ ...row }));
  const calls = [];
  const env = {
    slot: 0,
    refSlot: 0,
    state: { 0: rows, 1: false }, // users, loading
    refs: {},
    init: {},
    rows,
    calls,
    auth: { user: rows[1] },
  };
  env.setUserRole = async (...args) => {
    calls.push(args);
    if (overrides.setUserRole) return overrides.setUserRole(...args);
    const current = rows.find((row) => row.id === args[0]);
    return { ...current, role: args[1] };
  };
  globalThis.__U = env;
  const render = () => {
    globalThis.__U.slot = 0;
    globalThis.__U.refSlot = 0;
    return page.default({});
  };
  return { ...env, render };
}

function* walk(node) {
  if (Array.isArray(node)) for (const child of node) yield* walk(child);
  else if (node && typeof node === "object") {
    yield node;
    yield* walk(node.props?.children);
  } else if (node != null) yield node;
}
const all = (tree, type) => [...walk(tree)].filter((node) => node.type === type);
const strings = (tree) => [...walk(tree)].filter((node) => typeof node === "string");
const namedComponent = (tree, name) =>
  [...walk(tree)].find((node) => node && typeof node === "object" && typeof node.type === "function" && node.type.name === name);
const selects = (tree) => all(tree, "select");
const moreButtons = (tree) => all(tree, "button").filter((node) => node.props.children === "⋮");
const dialogs = (tree) =>
  all(tree, "section").filter((node) => typeof node.props.className === "string" && node.props.className.includes("dash-review-dialog"));
const roleMarks = (tree) =>
  all(tree, "span")
    .filter((node) => typeof node.props.className === "string" && node.props.className.startsWith("dash-role"))
    .map((node) => node.props.children);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const getToast = (tree) => namedComponent(tree, "Toast")?.props;
const getDialogProps = (tree) => namedComponent(tree, "ConfirmDialog")?.props;
const renderDialog = (tree) => {
  const node = namedComponent(tree, "ConfirmDialog");
  return node ? node.type(node.props) : null;
};
const filterSelect = (tree) => selects(tree).find((node) => node.props["aria-label"] === "Filter by role");
const editorSelect = (tree) => selects(renderDialog(tree))[0];

function openMenu(tree, fullName) {
  const button = moreButtons(tree).find((node) => node.props["aria-label"] === `Actions for ${fullName}`);
  assert.ok(button, `row menu for ${fullName}`);
  button.props.onClick();
}

function clickChangeRole(tree) {
  const menu = all(tree, "div").find((node) => node.props.className === "dash-more-menu");
  assert.ok(menu, "the row menu is open");
  const button = all(menu, "button").find((node) => node.props.children === "Change Role");
  assert.ok(button, "Change Role menu item");
  button.props.onClick();
}

function clickDialogButton(tree, label) {
  const dialog = dialogs(renderDialog(tree))[0];
  assert.ok(dialog, "a dialog is open");
  const button = all(dialog, "button").find((node) => node.props.children === label);
  assert.ok(button, `${label} button`);
  button.props.onClick();
}

function startEdit(env, fullName) {
  let tree = env.render();
  openMenu(tree, fullName);
  tree = env.render();
  clickChangeRole(tree);
  return env.render();
}

function changeEditorRole(tree, role) {
  const select = editorSelect(tree);
  assert.ok(select, "the role editor dropdown is open");
  select.props.onChange({ target: { value: role } });
}

test("the table keeps four columns, no Actions heading, and a row menu on every account", async () => {
  const page = await loadPage();
  const tree = setup(page).render();

  assert.deepEqual(all(tree, "th").map((node) => strings(node).join("")), ["User", "Role", "Joined", ""]);
  assert.equal(all(tree, "tr").length, 4, "a header row and three accounts");
  assert.equal(moreButtons(tree).length, 3);
  assert.equal(selects(tree).length, 1, "only the toolbar role filter is inline");
  assert.deepEqual(
    all(filterSelect(tree), "option").map((node) => node.props.children),
    ["All Roles", "Student", "Faculty", "Administrator"],
  );
  assert.deepEqual(roleMarks(tree), ["Student", "Administrator", "Faculty"]);
});

test("Change Role opens a labelled role dropdown with Cancel and Save", async () => {
  const page = await loadPage();
  const env = setup(page);
  const tree = startEdit(env, "Sok Dara");

  assert.equal(getDialogProps(tree)?.title, "Change role");
  assert.equal(getDialogProps(tree)?.confirmLabel, "Save");
  const dialog = dialogs(renderDialog(tree))[0];
  assert.ok(strings(dialog).includes("Role"), "the dropdown is labelled");
  assert.deepEqual(all(editorSelect(tree), "option").map((node) => node.props.children), ["Student", "Faculty", "Administrator"]);
  assert.ok(all(dialog, "button").some((node) => node.props.children === "Cancel"));
  assert.ok(all(dialog, "button").some((node) => node.props.children === "Save"));
});

test("the role filter works with search without reloading", async () => {
  const page = await loadPage();
  const { render } = setup(page);
  globalThis.__U.state[3] = "keo";
  globalThis.__U.state[4] = "faculty";

  const tree = render();
  assert.equal(all(tree, "tr").length, 2, "only the matching account remains");
  assert.deepEqual(roleMarks(tree), ["Faculty"]);
  assert.equal(filterSelect(tree).props.value, "faculty");
});

test("saving a non-admin role from the menu calls the API and shows success", async () => {
  const page = await loadPage();
  const env = setup(page);
  let tree = startEdit(env, "Sok Dara");

  changeEditorRole(tree, "faculty");
  tree = env.render();
  clickDialogButton(tree, "Save");
  await flush();
  tree = env.render();

  assert.deepEqual(env.calls, [[1, "faculty"]]);
  assert.deepEqual(roleMarks(tree), ["Faculty", "Administrator", "Faculty"], "the row uses the saved response");
  assert.equal(getDialogProps(tree), undefined);
  assert.deepEqual(getToast(tree)?.toast, { type: "success", message: "Role updated successfully for Sok Dara." });
});

test("promoting to admin asks for confirmation and Cancel restores the original role", async () => {
  const page = await loadPage();
  const env = setup(page);
  let tree = startEdit(env, "Sok Dara");

  changeEditorRole(tree, "admin");
  tree = env.render();
  clickDialogButton(tree, "Save");
  tree = env.render();

  assert.equal(getDialogProps(tree)?.title, "Promote to administrator?");
  const dialog = dialogs(renderDialog(tree))[0];
  assert.equal(dialog.props.role, "dialog");
  assert.equal(dialog.props["aria-modal"], "true");
  assert.ok(strings(dialog).some((text) => text.includes("Promote to administrator?")));
  assert.equal(env.calls.length, 0, "nothing is sent before confirmation");

  clickDialogButton(tree, "Cancel");
  tree = env.render();

  assert.deepEqual(roleMarks(tree), ["Student", "Administrator", "Faculty"]);
  assert.equal(getDialogProps(tree), undefined);
  assert.equal(env.calls.length, 0);
});

test("confirming admin promotion proceeds with the API request", async () => {
  const page = await loadPage();
  const env = setup(page);
  let tree = startEdit(env, "Sok Dara");

  changeEditorRole(tree, "admin");
  tree = env.render();
  clickDialogButton(tree, "Save");
  tree = env.render();
  clickDialogButton(tree, "Confirm role change");
  await flush();
  tree = env.render();

  assert.deepEqual(env.calls, [[1, "admin"]]);
  assert.deepEqual(roleMarks(tree), ["Administrator", "Administrator", "Faculty"]);
  assert.equal(getDialogProps(tree), undefined);
  assert.equal(getToast(tree)?.toast.type, "success");
});

test("an API error is shown verbatim and the role editor rolls back", async () => {
  const message = "At least one administrator must remain.";
  const page = await loadPage();
  const env = setup(page, { setUserRole: async () => { throw new Error(message); } });
  let tree = startEdit(env, "Chan Nita");

  changeEditorRole(tree, "faculty");
  tree = env.render();
  clickDialogButton(tree, "Save");
  await flush();
  tree = env.render();

  assert.deepEqual(env.calls, [[2, "faculty"]]);
  assert.deepEqual(roleMarks(tree), ["Student", "Administrator", "Faculty"]);
  assert.equal(getDialogProps(tree)?.title, "Change role");
  assert.equal(editorSelect(tree).props.value, "admin");
  assert.equal(namedComponent(renderDialog(tree), "ErrorText")?.props.children, message);
  assert.deepEqual(getToast(tree)?.toast, { type: "error", message });
});

test("a second save cannot be sent while the first request is in flight", async () => {
  const page = await loadPage();
  let finish;
  const env = setup(page, {
    setUserRole: () => new Promise((resolve) => { finish = resolve; }),
  });
  let tree = startEdit(env, "Sok Dara");

  changeEditorRole(tree, "faculty");
  tree = env.render();
  clickDialogButton(tree, "Save");
  tree = env.render();
  const busyDialog = dialogs(renderDialog(tree))[0];
  assert.ok(busyDialog);
  assert.ok(all(busyDialog, "button").every((node) => node.props.disabled));
  const busySave = all(busyDialog, "button").find((node) => node.props.children === "Saving...");
  assert.ok(busySave, "the save button is busy");
  busySave.props.onClick();
  assert.equal(env.calls.length, 1, "the duplicate click was ignored");

  finish({ ...ROWS[0], role: "faculty" });
  await flush();
  tree = env.render();
  assert.deepEqual(roleMarks(tree), ["Faculty", "Administrator", "Faculty"]);
});

test("searching narrows the account list without changing the role marks", async () => {
  const page = await loadPage();
  const { render } = setup(page);
  globalThis.__U.state[3] = "chan";

  const tree = render();
  assert.equal(all(tree, "tr").length, 2, "only the matching account remains");
  assert.deepEqual(roleMarks(tree), ["Administrator"]);
});
