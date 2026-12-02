// Review round 1 for SCRUM-179 (equipment photos). Adversarial cases only; none repeat equipmentImage.test.js.
// Set REVIEW_PG_URL to a throwaway local Postgres to run the server cases on the real pg driver as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { build } from "esbuild";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { seedDemo } from "../../scripts/seed-demo.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const MB2 = 2 * 1024 * 1024;
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (n) => Buffer.concat([SIG, Buffer.alloc(n - SIG.length)]);
const BACKENDS = [":memory:", process.env.REVIEW_PG_URL].filter(Boolean);
let seq = 0;

async function start(t, url, wrap = (db) => db) {
  const db = await openDb(url);
  const server = createApp(wrap(db)).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await db.close(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const send = (method, path, { headers = {}, body, cookie } = {}) =>
    fetch(`${root}${path}`, { method, headers: { ...headers, ...(cookie ? { cookie } : {}) }, body, ...(body?.getReader ? { duplex: "half" } : {}) });
  const tag = `${process.pid}${Date.now()}${seq++}`.replace(/\d/g, (d) => "abcdefghij"[d]); // emails take letters only
  const res = await fetch(`${root}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `chan.nita${tag}@cadt.edu.kh`, password: "goodpass1" }),
  });
  assert.equal(res.status, 201);
  const admin = res.headers.get("set-cookie").split(";")[0];
  await db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(`chan.nita${tag}@cadt.edu.kh`);
  const addItem = async () =>
    (await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Review cam', 'Camera', 1) RETURNING id").run()).lastInsertRowid;
  const upload = (id, body, headers = { "Content-Type": "image/png" }) => send("PUT", `/api/equipment/${id}/image`, { headers, body, cookie: admin });
  const stored = (id) => db.prepare("SELECT mime, octet_length(data)::int AS n, data FROM equipment_images WHERE equipment_id = ?").get(id);
  return { db, send, admin, addItem, upload, stored };
}

for (const url of BACKENDS) {
  const on = url === ":memory:" ? "PGlite" : "real Postgres";

  test(`[${on}] every byte value survives the round trip and the driver hands back a Buffer-compatible value`, async (t) => {
    const { send, addItem, upload, stored } = await start(t, url);
    const id = await addItem();
    const body = Buffer.concat([SIG, Buffer.from([0, 0x5c, 0x27, 0xff, 0x00, 0x5c, 0x78]), randomBytes(MB2 - SIG.length - 7)]);
    assert.equal((await upload(id, body)).status, 200);
    const row = await stored(id);
    assert.equal(row.n, MB2);
    assert.ok(Buffer.from(row.data).equals(body), "stored bytes differ");
    const got = await send("GET", `/api/equipment/${id}/image`);
    assert.equal(got.headers.get("content-length"), String(MB2));
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(body), "served bytes differ");
  });

  test(`[${on}] a gzip bomb and a chunked body without Content-Length are both capped at 2 MB of real bytes`, async (t) => {
    const { addItem, upload, stored } = await start(t, url);
    const id = await addItem();
    const bomb = gzipSync(png(20 * MB2));
    assert.ok(bomb.length < 100_000);
    const r1 = await upload(id, bomb, { "Content-Type": "image/png", "Content-Encoding": "gzip" });
    assert.equal(r1.status, 413);
    assert.deepEqual(await r1.json(), { error: "Photo must be 2 MB or smaller." });
    const exact = await upload(id, gzipSync(png(MB2)), { "Content-Type": "image/png", "Content-Encoding": "gzip" });
    assert.equal(exact.status, 200);
    assert.equal((await stored(id)).n, MB2);

    const id2 = await addItem();
    const chunks = [SIG, ...Array.from({ length: 33 }, () => Buffer.alloc(64 * 1024))]; // 2 MB + 8 + 64 KB
    const stream = new ReadableStream({ pull(c) { chunks.length ? c.enqueue(chunks.shift()) : c.close(); } });
    const r2 = await upload(id2, stream);
    assert.equal(r2.status, 413);
    assert.equal(await stored(id2), undefined);
  });

  test(`[${on}] media type parameters and case are accepted, but the served type is the bare constant`, async (t) => {
    const { send, addItem, upload, stored } = await start(t, url);
    const id = await addItem();
    for (const type of ["IMAGE/PNG", "image/png; charset=utf-8", "Image/Png ; x=\"<script>\""]) {
      const res = await upload(id, png(64), { "Content-Type": type });
      assert.equal(res.status, 200, `${type}: ${await res.text()}`);
      assert.equal((await stored(id)).mime, "image/png", type);
      assert.equal((await send("GET", `/api/equipment/${id}/image`)).headers.get("content-type"), "image/png", type);
    }
  });

  test(`[${on}] an HTML/PNG polyglot is served inert, with no cookie, frame or sniffing, and a 404 is never cached for a year`, async (t) => {
    const { send, admin, addItem, upload } = await start(t, url);
    const id = await addItem();
    const poly = Buffer.concat([SIG, Buffer.from("<html><script>fetch('/api/users',{credentials:'include'})</script>")]);
    assert.equal((await upload(id, poly)).status, 200);
    const got = await send("GET", `/api/equipment/${id}/image?v=x`, { cookie: admin, headers: { Accept: "text/html" } });
    assert.equal(got.headers.get("content-type"), "image/png");
    assert.equal(got.headers.get("x-content-type-options"), "nosniff");
    assert.equal(got.headers.get("x-frame-options"), "DENY");
    assert.match(got.headers.get("content-security-policy"), /sandbox/);
    assert.equal(got.headers.get("set-cookie"), null, "a public, year-long cached response must never set a cookie");
    assert.equal((await send("DELETE", `/api/equipment/${id}/image`, { cookie: admin })).status, 204);
    const gone = await send("GET", `/api/equipment/${id}/image?v=x`);
    assert.equal(gone.status, 404);
    assert.doesNotMatch(gone.headers.get("cache-control") ?? "", /immutable|max-age=[1-9]/);
  });

  test(`[${on}] the photo route does not open a hole in the JSON-only rule or leak checks to guests`, async (t) => {
    const { send, admin, addItem, upload } = await start(t, url);
    const id = await addItem();
    const pngHeaders = { "Content-Type": "image/png" };
    const post = await send("POST", "/api/equipment", { headers: pngHeaders, body: png(64), cookie: admin });
    assert.deepEqual([post.status, await post.json()], [415, { error: "JSON only." }]);
    const put = await send("PUT", `/api/equipment/${id}`, { headers: pngHeaders, body: png(64), cookie: admin });
    assert.deepEqual([put.status, await put.json()], [415, { error: "JSON only." }]);
    assert.equal((await upload(id, JSON.stringify({ a: 1 }), { "Content-Type": "application/json" })).status, 415);
    assert.equal((await upload(id, "a=1", { "Content-Type": "application/x-www-form-urlencoded" })).status, 415);
    assert.equal((await send("PUT", `/api/equipment/${id}/image`, { headers: { "Content-Type": "text/plain" }, body: "x" })).status, 401);
    assert.equal((await send("PATCH", `/api/equipment/${id}/image`, { headers: pngHeaders, body: png(64), cookie: admin })).status, 415); // the JSON-only rule answers first
  });

  test(`[${on}] the item deleted between the existence check and the insert answers 404, not 500`, async (t) => {
    let victim;
    const wrap = (db) => {
      const w = Object.create(db);
      w.prepare = (sql) => {
        const st = db.prepare(sql);
        if (!sql.startsWith("INSERT INTO equipment_images") || !victim) return st;
        return { ...st, run: async (...p) => { await db.prepare("DELETE FROM equipment WHERE id = ?").run(victim); return st.run(...p); } };
      };
      return w;
    };
    const { addItem, upload, stored } = await start(t, url, wrap);
    victim = await addItem();
    const res = await upload(victim, png(64));
    assert.deepEqual([res.status, await res.json()], [404, { error: "Equipment not found." }]);
    assert.equal(await stored(victim), undefined);
  });

  test(`[${on}] the item deleted right after the photo is written answers 404, not a 500 from asEquipment(undefined)`, async (t) => {
    let victim;
    const wrap = (db) => {
      const w = Object.create(db);
      w.prepare = (sql) => {
        const st = db.prepare(sql);
        if (!sql.startsWith("INSERT INTO equipment_images") || !victim) return st;
        return { ...st, run: async (...p) => { const r = await st.run(...p); await db.prepare("DELETE FROM equipment WHERE id = ?").run(victim); return r; } };
      };
      return w;
    };
    const { addItem, upload } = await start(t, url, wrap);
    victim = await addItem();
    const res = await upload(victim, png(64));
    assert.equal(res.status, 404, `got ${res.status} ${await res.text()}`);
  });
}

test("an existing database from before this feature gains the table, with RLS, on the next start, and a second start is harmless", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "photo-migrate-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const old = await openDb(folder);
  await old.exec("DROP TABLE equipment_images");
  await old.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Old item', 'Camera', 2)").run();
  await old.close();
  for (let i = 0; i < 2; i++) {
    const db = await openDb(folder);
    const flag = await db.prepare("SELECT relrowsecurity FROM pg_class WHERE relname = 'equipment_images'").get();
    assert.equal(flag?.relrowsecurity, true, `start ${i + 1}`);
    const app = createApp(db).listen(0, "127.0.0.1");
    await once(app, "listening");
    const list = await (await fetch(`http://127.0.0.1:${app.address().port}/api/equipment`)).json();
    assert.equal(list.equipment[0].imageUrl, null);
    app.close();
    await db.close();
  }
});

test("seed-demo empties the photos with everything else, so a reused id never shows a stale photo", async () => {
  const db = await openDb(":memory:");
  try {
    await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Old', 'Camera', 1)").run();
    await db.prepare("INSERT INTO equipment_images (equipment_id, mime, data) VALUES (1, 'image/png', ?)").run(png(64));
    await seedDemo(db, "Reviewpass42");
    assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM equipment_images").get()).n, 0);
  } finally {
    await db.close();
  }
});

test("the frontend request helper still sends JSON everywhere else, and sends the photo untouched", async () => {
  const calls = [];
  let reply = () => new Response(JSON.stringify({ equipment: { id: 5, imageUrl: "/api/equipment/5/image?v=1" } }), { status: 200 });
  globalThis.window ??= new EventTarget();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, ...init }); return reply(); };
  try {
    const api = await import("../../../frontend/src/equipment/api.js");
    await api.updateEquipment(5, { name: "Cam" });
    await api.createEquipment({ name: "Cam" });
    await api.listEquipment();
    reply = () => new Response(null, { status: 204 });
    await api.deleteEquipment(5);
    assert.deepEqual(calls.map((c) => [c.method, c.url, c.headers?.["Content-Type"], c.body]), [
      ["PUT", "/api/equipment/5", "application/json", '{"name":"Cam"}'],
      ["POST", "/api/equipment", "application/json", '{"name":"Cam"}'],
      ["GET", "/api/equipment", undefined, undefined],
      ["DELETE", "/api/equipment/5", undefined, undefined],
    ]);

    calls.length = 0;
    reply = () => new Response(JSON.stringify({ equipment: { id: 5, imageUrl: "/api/equipment/5/image?v=2" } }), { status: 200 });
    const file = new Blob([SIG], { type: "image/webp" });
    const item = { id: 5, imageUrl: "/api/equipment/5/image?v=1" };
    assert.equal((await api.applyPhoto(item, { file, remove: true })).imageUrl, "/api/equipment/5/image?v=2"); // a new file wins over remove
    assert.equal(calls[0].body, file);
    assert.equal(calls[0].headers["Content-Type"], "image/webp");
    reply = () => new Response(null, { status: 204 });
    assert.equal((await api.applyPhoto(item, { file: null, remove: true })).imageUrl, null);
    assert.deepEqual([calls[1].method, calls[1].url], ["DELETE", "/api/equipment/5/image"]);
    assert.equal(await api.applyPhoto(item, { file: null, remove: false }), item);
    assert.equal(calls.length, 2);

    reply = () => new Response(JSON.stringify({ error: "Photo must be 2 MB or smaller." }), { status: 413 });
    await assert.rejects(api.uploadEquipmentImage(5, file), { message: "Photo must be 2 MB or smaller.", status: 413 });
    reply = () => new Response("<html>Request Entity Too Large</html>", { status: 413 }); // a proxy's own page
    await assert.rejects(api.uploadEquipmentImage(5, file), { message: "Something went wrong. Try again.", status: 413 });
  } finally {
    globalThis.fetch = realFetch;
  }
});

// PhotoField with a fake React whose hooks are recorded, so effects and their cleanups can be driven by hand.
async function loadPhotoField() {
  const virtual = {
    entry: `import { renderToStaticMarkup } from "react-dom/server.browser";
      import { jsx } from "react/jsx-runtime";
      import PhotoField from "./frontend/src/components/equipment/PhotoField.jsx";
      export const render = (props) => { globalThis.__H.i = 0; globalThis.__H.effects = []; return renderToStaticMarkup(jsx(PhotoField, props)); };
      export const call = (props) => { globalThis.__H.i = 0; globalThis.__H.effects = []; return PhotoField(props); };`,
    react: `export const useId = () => ":r1:";
      export const useState = (init) => { const H = globalThis.__H; const i = H.i++; if (!(i in H.state)) H.state[i] = init;
        return [H.state[i], (v) => { H.state[i] = typeof v === "function" ? v(H.state[i]) : v; }]; };
      export const useEffect = (fn, deps) => { globalThis.__H.effects.push({ fn, deps }); };`,
  };
  const isField = (importer) => importer.replaceAll("\\", "/").endsWith("/equipment/PhotoField.jsx");
  const result = await build({
    entryPoints: ["entry"], bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "photo-field-fakes",
      setup(b) {
        b.onResolve({ filter: /^entry$/ }, () => ({ path: "entry", namespace: "v" }));
        b.onResolve({ filter: /^react$/ }, (a) => (isField(a.importer) ? { path: "react", namespace: "v" } : undefined));
        b.onLoad({ filter: /.*/, namespace: "v" }, (a) => ({ contents: virtual[a.path], loader: "js", resolveDir: ROOT }));
      },
    }],
  });
  const dir = mkdtempSync(join(tmpdir(), "photo-field-"));
  const file = join(dir, "field.mjs");
  writeFileSync(file, result.outputFiles[0].text);
  try { return await import(pathToFileURL(file).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("PhotoField: labelled input, every described-by id exists, bad files are refused, and each object URL is revoked", async () => {
  const { render, call } = await loadPhotoField();
  const changes = [];
  const onChange = (p) => changes.push(p);
  globalThis.__H = { state: {} };
  let html = render({ photo: { file: null, remove: false }, onChange, currentUrl: "/api/equipment/3/image?v=1", errorId: "form-err" });
  assert.match(html, /<label for=":r1:">Photo \(optional\)<\/label>/);
  assert.match(html, /<input id=":r1:" type="file" accept="image\/jpeg,image\/png,image\/webp" aria-describedby=":r1:-hint form-err"/);
  assert.match(html, /<p class="hint" id=":r1:-hint">/);
  assert.match(html, /<img src="\/api\/equipment\/3\/image\?v=1" alt="Current photo"/);
  assert.match(html, /<button type="button" class="btn-outline">Remove photo<\/button>/);

  // A GIF and an oversized PNG are refused before any upload; the input is cleared and the error is announced via describedby.
  const el = { files: [new File(["x"], "a.gif", { type: "image/gif" })], value: "C:\\fakepath\\a.gif" };
  call({ photo: { file: null, remove: true }, onChange }).props.children[1].props.onChange({ target: el });
  assert.equal(el.value, "");
  assert.deepEqual(changes.at(-1), { file: null, remove: true });
  html = render({ photo: { file: null, remove: false }, onChange });
  assert.match(html, /aria-describedby=":r1:-hint :r1:-error" aria-invalid="true"/);
  assert.match(html, /id=":r1:-error">Photo must be a JPEG, PNG or WebP image\./);
  const big = { files: [new File([new Uint8Array(MB2 + 1)], "b.png", { type: "image/png" })], value: "b" };
  call({ photo: { file: null, remove: false }, onChange }).props.children[1].props.onChange({ target: big });
  assert.equal(changes.at(-1).file, null);
  assert.match(render({ photo: { file: null, remove: false }, onChange }), /2 MB or smaller/);

  // Object URLs: each created one is revoked by its cleanup, so picking files over and over leaks nothing.
  const made = [], revoked = [];
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => { const u = `blob:x/${made.length}`; made.push(u); return u; };
  URL.revokeObjectURL = (u) => revoked.push(u);
  try {
    let cleanup;
    for (let i = 0; i < 3; i++) {
      const file = new File([SIG], `p${i}.png`, { type: "image/png" });
      call({ photo: { file, remove: false }, onChange });
      cleanup?.();
      cleanup = globalThis.__H.effects[0].fn();
      assert.deepEqual(globalThis.__H.effects[0].deps, [file]);
    }
    cleanup();
    assert.deepEqual(revoked, made);
  } finally {
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  }
});
