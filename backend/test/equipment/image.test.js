import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { asCard, CATEGORY_IMAGES } from "../../../frontend/src/equipment/cards.js";

const GOOD = "goodpass1";
const student = (name) => `${name}@student.cadt.edu.kh`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake png body")]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake jpeg body")]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBPVP8 ")]);

async function start(t) {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await db.close(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const send = (method, path, { type, body, cookie } = {}) =>
    fetch(`${root}${path}`, { method, headers: { ...(type ? { "Content-Type": type } : {}), ...(cookie ? { cookie } : {}) }, body });
  const signup = async (email) => {
    const res = await fetch(`${root}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: GOOD }),
    });
    assert.equal(res.status, 201);
    return res.headers.get("set-cookie").split(";")[0];
  };
  const studentCookie = await signup(student("sok.dara"));
  const admin = await signup(student("keo.bopha"));
  await db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(student("keo.bopha"));
  const addItem = async (name = "Projector") =>
    (await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES (?, 'Projector', 1) RETURNING id").run(name)).lastInsertRowid;
  const upload = (id, bytes, type = "image/png") => send("PUT", `/api/equipment/${id}/image`, { type, body: bytes, cookie: admin });
  return { db, send, studentCookie, admin, addItem, upload };
}

test("an uploaded photo is served back byte for byte with long caching and a locked-down CSP", async (t) => {
  const { send, addItem, upload } = await start(t);
  const id = await addItem();
  const res = await upload(id, PNG);
  assert.equal(res.status, 200);
  const { equipment } = await res.json();
  assert.match(equipment.imageUrl, new RegExp(`^/api/equipment/${id}/image\\?v=`));

  const got = await send("GET", equipment.imageUrl); // public: no cookie
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(got.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG);

  for (const [bytes, type] of [[JPEG, "image/jpeg"], [WEBP, "image/webp"]]) {
    assert.equal((await upload(id, bytes, type)).status, 200);
    const again = await send("GET", `/api/equipment/${id}/image`);
    assert.equal(again.headers.get("content-type"), type);
    assert.deepEqual(Buffer.from(await again.arrayBuffer()), bytes);
  }
});

test("imageUrl is null without a photo, shows in the list and detail, and changes after a re-upload", async (t) => {
  const { send, addItem, upload } = await start(t);
  const withPhoto = await addItem("Camera");
  const without = await addItem("Cable");
  const first = (await (await upload(withPhoto, PNG)).json()).equipment.imageUrl;
  await new Promise((r) => setTimeout(r, 5));
  const second = (await (await upload(withPhoto, JPEG, "image/jpeg")).json()).equipment.imageUrl;
  assert.notEqual(first, second);

  const list = (await (await send("GET", "/api/equipment")).json()).equipment;
  assert.equal(list.find((e) => e.id === withPhoto).imageUrl, second);
  assert.equal(list.find((e) => e.id === without).imageUrl, null);
  assert.equal((await (await send("GET", `/api/equipment/${withPhoto}`)).json()).equipment.imageUrl, second);
  assert.equal((await send("GET", `/api/equipment/${without}/image`)).status, 404);
});

test("only administrators may upload or remove, and only real JPEG, PNG or WebP files are kept", async (t) => {
  const { send, addItem, upload, studentCookie, admin } = await start(t);
  const id = await addItem();
  const path = `/api/equipment/${id}/image`;
  assert.equal((await send("PUT", path, { type: "image/png", body: PNG })).status, 401);
  assert.equal((await send("PUT", path, { type: "image/png", body: PNG, cookie: studentCookie })).status, 403);
  assert.equal((await send("DELETE", path)).status, 401);
  assert.equal((await send("DELETE", path, { cookie: studentCookie })).status, 403);

  for (const type of ["image/svg+xml", "image/gif", "text/plain", "application/octet-stream"]) {
    const res = await upload(id, Buffer.from("<svg onload=alert(1)/>"), type);
    assert.equal(res.status, 415, type);
    assert.match((await res.json()).error, /JPEG, PNG or WebP/);
  }
  assert.equal((await send("PUT", path, { body: PNG, cookie: admin })).status, 415); // no Content-Type

  assert.equal((await upload(id, JPEG, "image/png")).status, 400); // PNG label, JPEG bytes
  assert.equal((await upload(id, PNG, "image/webp")).status, 400);
  assert.equal((await upload(id, Buffer.from("RIFF\0\0\0\0WAVE"), "image/webp")).status, 400);
  assert.equal((await upload(id, Buffer.alloc(0))).status, 400);
  assert.equal((await send("GET", path)).status, 404); // nothing was stored by the refused uploads
});

test("the size limit is 2 MB exactly and the 413 carries its own message", async (t) => {
  const { addItem, upload } = await start(t);
  const id = await addItem();
  const big = (n) => Buffer.concat([PNG, Buffer.alloc(n - PNG.length)]);
  const over = await upload(id, big(2 * 1024 * 1024 + 1));
  assert.equal(over.status, 413);
  assert.deepEqual(await over.json(), { error: "Photo must be 2 MB or smaller." });
  assert.equal((await upload(id, big(2 * 1024 * 1024))).status, 200);
});

test("unknown or invalid ids answer 404 and DELETE removes the photo", async (t) => {
  const { send, addItem, upload, admin } = await start(t);
  const id = await addItem();
  for (const bad of ["9999", "0", "abc", "-1"]) {
    assert.equal((await upload(bad, PNG)).status, 404, bad);
    assert.equal((await send("DELETE", `/api/equipment/${bad}/image`, { cookie: admin })).status, 404, bad);
    assert.equal((await send("GET", `/api/equipment/${bad}/image`)).status, 404, bad);
  }
  await upload(id, PNG);
  assert.equal((await send("DELETE", `/api/equipment/${id}/image`, { cookie: admin })).status, 204);
  assert.equal((await send("GET", `/api/equipment/${id}/image`)).status, 404);
  assert.equal((await (await send("GET", `/api/equipment/${id}`)).json()).equipment.imageUrl, null);
  assert.equal((await send("DELETE", `/api/equipment/${id}/image`, { cookie: admin })).status, 204); // already gone is fine
});

test("deleting the equipment removes its photo row, and JSON routes still refuse non-JSON bodies", async (t) => {
  const { db, send, addItem, upload, admin } = await start(t);
  const id = await addItem();
  await upload(id, PNG);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM equipment_images").get()).n, 1);
  assert.equal((await send("DELETE", `/api/equipment/${id}`, { cookie: admin })).status, 204);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM equipment_images").get()).n, 0);
  assert.equal((await send("PUT", `/api/equipment/${id}`, { type: "text/plain", body: "x", cookie: admin })).status, 415);
});

test("asCard prefers the uploaded photo and falls back to the category picture", () => {
  const base = { id: 1, name: "Cam", category: "Camera", quantity: 1, available: 1 };
  assert.equal(asCard({ ...base, imageUrl: "/api/equipment/1/image?v=x" }).image, "/api/equipment/1/image?v=x");
  assert.equal(asCard({ ...base, imageUrl: null }).image, CATEGORY_IMAGES.Camera);
  assert.equal(asCard({ ...base, category: "Nope" }).image, CATEGORY_IMAGES.Other);
});
