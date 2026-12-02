import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
let menuModule;

async function loadMenu() {
  if (menuModule) return menuModule;
  const virtual = {
    react: `export const useState = (initial) => {
        const p = globalThis.__P;
        p.slot ??= 0;
        const i = p.slot++;
        if (!(i in p.state.values)) p.state.values[i] = initial;
        return [p.state.values[i], (next) => {
          p.state.values[i] = typeof next === "function" ? next(p.state.values[i]) : next;
        }];
      };
      export const useRef = (initial) => {
        const p = globalThis.__P;
        p.refSlot ??= 0;
        const i = p.refSlot++;
        return p.refs[i] ??= { current: initial ?? null };
      };
      export const useEffect = (effect) => globalThis.__P.state.effects.push(effect);`,
    "fake/jsx-runtime": `export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "f";`,
  };
  const result = await build({
    entryPoints: [join(ROOT, "frontend/src/components/UserProfileMenu.jsx")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    jsx: "automatic",
    jsxImportSource: "fake",
    logLevel: "silent",
    plugins: [
      {
        name: "fakes",
        setup(b) {
          b.onResolve({ filter: /^react$|^fake\/jsx-runtime$/ }, (a) => ({ path: a.path, namespace: "v" }));
          b.onLoad({ filter: /.*/, namespace: "v" }, (a) => ({ contents: virtual[a.path], loader: "js" }));
        },
      },
    ],
  });
  menuModule = await import(`data:text/javascript,${encodeURIComponent(result.outputFiles[0].text)}`);
  return menuModule;
}

function* walk(node) {
  if (Array.isArray(node)) for (const child of node) yield* walk(child);
  else if (node && typeof node === "object") {
    yield node;
    yield* walk(node.props?.children);
  } else if (node != null) yield node;
}

const listeners = {};
globalThis.document = {
  addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter((item) => item !== fn); },
};

function reset(user, onLogout) {
  globalThis.__P = { state: { values: {}, effects: [] }, refs: [] };
  for (const key of Object.keys(listeners)) delete listeners[key];
  const { default: UserProfileMenu } = menuModule;
  return () => {
    globalThis.__P.slot = 0;
    globalThis.__P.refSlot = 0;
    return UserProfileMenu({ user, onLogout });
  };
}

const nodes = (tree) => [...walk(tree)];
const byClass = (tree, name) =>
  nodes(tree).find((node) => typeof node.props?.className === "string" && node.props.className.split(" ").includes(name));
const text = (tree, tag) => nodes(tree).find((node) => node.type === tag)?.props?.children;

test("UserProfileMenu shows the signed-in user's initials, name and plain role for every role", async () => {
  const menu = await loadMenu();
  for (const [role, label] of [["student", "Student"], ["faculty", "Faculty"], ["admin", "Administrator"]]) {
    const render = reset({ fullName: "Sok Dara", role }, () => {});
    const tree = render();
    assert.equal(text(byClass(tree, "profile-avatar"), "span"), "SD");
    assert.equal(text(byClass(tree, "profile-meta"), "strong"), "Sok Dara");
    assert.equal(text(byClass(tree, "profile-meta"), "small"), label);
    assert.equal(byClass(tree, "profile-menu-trigger").props["aria-expanded"], false);
    assert.equal(byClass(tree, "profile-menu-trigger").props["aria-haspopup"], "menu");
    assert.ok(nodes(tree).some((node) => node.type?.name === "ChevronDownIcon"));
    assert.equal(byClass(tree, "profile-dropdown"), undefined);
  }
});

test("UserProfileMenu opens and closes the dropdown and logs out through the supplied handler", async () => {
  const menu = await loadMenu();
  let calls = 0;
  const render = reset({ fullName: "Sok Dara", role: "admin" }, () => { calls++; });

  byClass(render(), "profile-menu-trigger").props.onClick();

  const open = render();
  const dropdown = byClass(open, "profile-dropdown");
  assert.ok(dropdown);
  assert.equal(text(byClass(dropdown, "profile-dropdown-user"), "strong"), "Sok Dara");
  assert.equal(nodes(byClass(dropdown, "profile-dropdown-user")).find((node) => node.type === "span").props.children, "Administrator");
  const logout = byClass(dropdown, "profile-dropdown-logout");
  assert.equal(logout.props.role, "menuitem");
  assert.ok(nodes(logout).includes("Log out"));
  assert.ok(nodes(logout.props.children).some((node) => node.type?.name === "LogoutIcon"));

  logout.props.onClick();
  assert.equal(calls, 1);
  assert.equal(byClass(render(), "profile-dropdown"), undefined);
});

test("UserProfileMenu closes on outside pointerdown and Escape", async () => {
  const menu = await loadMenu();
  const render = reset({ fullName: "Sok Dara", role: "student" }, () => {});

  byClass(render(), "profile-menu-trigger").props.onClick();
  render();
  globalThis.__P.refs[0].current = { contains: () => false };
  globalThis.__P.state.effects.at(-1)();
  listeners.pointerdown[0]({ target: {} });
  assert.equal(byClass(render(), "profile-dropdown"), undefined);

  byClass(render(), "profile-menu-trigger").props.onClick();
  render();
  globalThis.__P.state.effects.at(-1)();
  listeners.keydown[0]({ key: "Escape" });
  assert.equal(byClass(render(), "profile-dropdown"), undefined);
});
