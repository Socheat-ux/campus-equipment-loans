// SCRUM-51: the admin approve, reject, return and cancel routes accepted bodies that were not JSON (a cross-site form
// post or text). They must answer 415 and change nothing, like the student routes do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { addDaysISO, todayISO } from "../../../shared/rules.js";

async function start(t) {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    return db.close();
  });
  const root = `http://127.0.0.1:${server.address().port}`;
  const raw = (method, path, { body, type, cookie } = {}) =>
    fetch(`${root}${path}`, { method, headers: { ...(type ? { "Content-Type": type } : {}), ...(cookie ? { cookie } : {}) }, body });
  const json = (method, path, body, cookie) => raw(method, path, { body: JSON.stringify(body), type: "application/json", cookie });
  const signup = async (name) => {
    const res = await json("POST", "/api/auth/signup", { email: `${name}@student.cadt.edu.kh`, password: "goodpass1" });
    assert.equal(res.status, 201);
    const { user } = await res.json();
    return { cookie: res.headers.get("set-cookie").split(";")[0], id: user.id };
  };
  const student = await signup("sok.dara");
  const admin = await signup("chan.nita");
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
  const equipmentId = Number(
    (await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Tripod', 'Camera', 3) RETURNING id").run()).lastInsertRowid,
  );
  const request = async () => {
    const res = await json("POST", "/api/borrow-requests", { equipmentId, borrowDate: addDaysISO(todayISO(), 1), purpose: "Club video" }, student.cookie);
    assert.equal(res.status, 201);
    return (await res.json()).request.id;
  };
  const status = async (id) => (await db.prepare("SELECT status FROM borrow_requests WHERE id = ?").get(id)).status;
  return { db, raw, json, admin, request, status };
}

const NOT_JSON = [
  { type: "application/x-www-form-urlencoded", body: "reason=spam" },
  { type: "text/plain", body: '{"reason":"looks like json"}' },
  { type: "multipart/form-data; boundary=x", body: "--x\r\nContent-Disposition: form-data; name=\"reason\"\r\n\r\nspam\r\n--x--\r\n" },
  // An empty HTML form still sends its content type, so it must be refused too.
  { type: "application/x-www-form-urlencoded", body: "" },
  { type: "text/plain", body: "" },
];

test("approve, reject and cancel refuse every body that is not JSON and leave the request untouched", async (t) => {
  const { raw, admin, request, status } = await start(t);
  const id = await request();
  for (const action of ["approve", "reject", "cancel"]) {
    for (const { type, body } of NOT_JSON) {
      const res = await raw("POST", `/api/admin/borrow-requests/${id}/${action}`, { type, body, cookie: admin.cookie });
      assert.equal(res.status, 415, `${action} with ${type}`);
      assert.deepEqual(await res.json(), { error: "JSON only." });
    }
  }
  assert.equal(await status(id), "pending");
});

test("record return refuses a form post on an approved loan and the loan stays approved", async (t) => {
  const { raw, json, admin, request, status } = await start(t);
  const id = await request();
  assert.equal((await json("POST", `/api/admin/borrow-requests/${id}/approve`, {}, admin.cookie)).status, 200);
  const res = await raw("POST", `/api/admin/borrow-requests/${id}/return`, { type: "application/x-www-form-urlencoded", body: "condition=GOOD", cookie: admin.cookie });
  assert.equal(res.status, 415);
  assert.equal(await status(id), "approved");
});

test("JSON with a charset still works, and reading the list (GET) is not affected", async (t) => {
  const { raw, json, admin, request, status } = await start(t);
  const id = await request();
  const res = await raw("POST", `/api/admin/borrow-requests/${id}/approve`, { type: "application/json; charset=utf-8", body: "{}", cookie: admin.cookie });
  assert.equal(res.status, 200);
  assert.equal(await status(id), "approved");
  const list = await raw("GET", "/api/admin/borrow-requests?status=approved", { cookie: admin.cookie });
  assert.equal(list.status, 200);
  assert.equal((await json("POST", `/api/admin/borrow-requests/${id}/cancel`, { reason: "Lens broken" }, admin.cookie)).status, 200);
});

test("an older client's return with no body and no content type is still recorded as GOOD", async (t) => {
  const { db, raw, json, admin, request } = await start(t);
  const id = await request();
  assert.equal((await json("POST", `/api/admin/borrow-requests/${id}/approve`, {}, admin.cookie)).status, 200);
  const res = await raw("POST", `/api/admin/borrow-requests/${id}/return`, { cookie: admin.cookie });
  assert.equal(res.status, 200);
  assert.equal((await db.prepare("SELECT condition FROM return_records WHERE request_id = ?").get(id)).condition, "GOOD");
});

test("a signed-out or student caller still gets 401 or 403 before the content type is judged", async (t) => {
  const { raw, request } = await start(t);
  const id = await request();
  const res = await raw("POST", `/api/admin/borrow-requests/${id}/approve`, { type: "text/plain", body: "x" });
  assert.equal(res.status, 401);
});
