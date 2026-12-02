import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { asCard } from "../../../frontend/src/equipment/cards.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const REAL_REACT = join(ROOT, "node_modules/react/index.js").replaceAll("\\", "/");

let pageModule;
async function loadPage() {
  if (pageModule) return pageModule;
  const virtual = {
    entry: `import { renderToStaticMarkup } from "react-dom/server.browser";
      import { jsx } from "react/jsx-runtime";
      import { MemoryRouter } from "react-router-dom";
      import HomePage from "./frontend/src/pages/HomePage.jsx";
      import { asCard } from "./frontend/src/equipment/cards.js";
      export const render = (rows) => {
        globalThis.__EQUIPMENT_STATE = {
          0: rows.map(asCard),
          1: false,
          2: "",
          3: "",
          4: "All Equipment",
          5: false,
        };
        globalThis.__EQUIPMENT_HOOK = 0;
        return renderToStaticMarkup(jsx(MemoryRouter, { children: jsx(HomePage, {}) }));
      };`,
    react: `import * as React from "${REAL_REACT}";
      export * from "${REAL_REACT}";
      export const useState = (initial) => {
        const slot = globalThis.__EQUIPMENT_HOOK++;
        return slot in globalThis.__EQUIPMENT_STATE
          ? [globalThis.__EQUIPMENT_STATE[slot], () => {}]
          : React.useState(initial);
      };
      export const useEffect = () => {};
      export const useCallback = (fn) => fn;
      export const useMemo = (fn) => fn();
      export default React;`,
    api: "export const listEquipment = async () => globalThis.__EQUIPMENT_ROWS;",
    header: `import { jsx } from "react/jsx-runtime";
      export default function StudentHeader() {
        return jsx("header", { "data-testid": "student-header" });
      }`,
  };
  const isHomePage = (importer) => importer.replaceAll("\\", "/").endsWith("/frontend/src/pages/HomePage.jsx");
  const result = await build({
    entryPoints: ["entry"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    logLevel: "silent",
    loader: { ".css": "empty" },
    define: { "import.meta.env.DEV": "false", "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "equipment-card-test-fakes",
        setup(b) {
          b.onResolve({ filter: /^entry$/ }, () => ({ path: "entry", namespace: "v" }));
          b.onResolve({ filter: /^react$/ }, (args) =>
            isHomePage(args.importer) ? { path: "react", namespace: "v" } : undefined,
          );
          b.onResolve({ filter: /equipment\/api\.js$/ }, (args) =>
            isHomePage(args.importer) ? { path: "api", namespace: "v" } : undefined,
          );
          b.onResolve({ filter: /StudentHeader\.jsx$/ }, (args) =>
            isHomePage(args.importer) ? { path: "header", namespace: "v" } : undefined,
          );
          b.onLoad({ filter: /.*/, namespace: "v" }, (args) => ({ contents: virtual[args.path], loader: "js", resolveDir: ROOT }));
        },
      },
    ],
  });
  const dir = mkdtempSync(join(tmpdir(), "equipment-cards-"));
  const file = join(dir, "page.mjs");
  writeFileSync(file, result.outputFiles[0].text);
  try {
    pageModule = await import(pathToFileURL(file).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return pageModule;
}

const cardOf = (html, name) =>
  html
    .split('<article class="equipment-card"')
    .slice(1)
    .map((chunk) => chunk.split("</article>")[0])
    .find((chunk) => chunk.includes(`<h3>${name}</h3>`));

test("cards bind each item's own asset ID and room location from the API rows", async () => {
  const { render } = await loadPage();
  const html = render([
    { id: 1, name: "Laptop", category: "Laptop", quantity: 2, available: 2, assetId: "CG-0001", location: "A001" },
    { id: 2, name: "Projector", category: "Projector", quantity: 1, available: 1, assetId: "CG-0002", location: "A005" },
    { id: 3, name: "Cable", category: "Accessories", quantity: 3, available: 3, assetId: "CG-0003", location: "   " },
  ]);

  const laptop = cardOf(html, "Laptop");
  const projector = cardOf(html, "Projector");
  const cable = cardOf(html, "Cable");
  assert.ok(laptop && projector && cable);

  assert.match(laptop, /A001/);
  assert.match(laptop, /CG-0001/);
  assert.doesNotMatch(laptop, /A005|CG-0002|Library Tech Hub|EQ-0001/);

  assert.match(projector, /A005/);
  assert.match(projector, /CG-0002/);
  assert.doesNotMatch(projector, /A001|CG-0001|Library Tech Hub|EQ-0001/);

  assert.match(cable, /CG-0003/);
  assert.doesNotMatch(cable, /LOCATION|A001|A005|Library Tech Hub|Main store/);
  assert.doesNotMatch(html, /Library Tech Hub|EQ-0001/);
});

test("asCard leaves missing locations empty and accepts snake_case API fields", () => {
  const base = { id: 9, name: "Mic", category: "Audio", quantity: 1, available: 1 };
  assert.equal(asCard({ ...base, location: null }).location, "");
  assert.equal(asCard({ ...base, location: undefined }).location, "");
  assert.equal(asCard({ ...base, location: "" }).location, "");
  assert.equal(asCard({ ...base, asset_id: "CG-0009", location: "A005" }).assetId, "CG-0009");
  assert.equal(asCard({ ...base }).location, "");
});

test("the equipment API returns the stored asset ID and room location for each item", async (t) => {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.close();
  });
  const insert = db.prepare("INSERT INTO equipment (name, category, quantity, asset_id, location) VALUES (?, ?, ?, ?, ?)");
  await insert.run("Laptop", "Laptop", 2, "CG-0001", "A001");
  await insert.run("Projector", "Projector", 1, "CG-0002", "A005");

  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/equipment`);
  assert.equal(res.status, 200);
  const rows = (await res.json()).equipment.map(asCard);
  assert.deepEqual(
    rows.map(({ name, assetId, location }) => ({ name, assetId, location })),
    [
      { name: "Laptop", assetId: "CG-0001", location: "A001" },
      { name: "Projector", assetId: "CG-0002", location: "A005" },
    ],
  );
});
