// SCRUM-49: a student must type a reason to cancel, but the server dropped it, so the admin's Cancelled tab showed "—".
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
  const call = (method, path, body, cookie, type = "application/json") =>
    fetch(`${root}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": type }), ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  const signup = async (name) => {
    const res = await call("POST", "/api/auth/signup", { email: `${name}@student.cadt.edu.kh`, password: "goodpass1" });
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
    const res = await call("POST", "/api/borrow-requests", { equipmentId, borrowDate: addDaysISO(todayISO(), 1), purpose: "Club video" }, student.cookie);
    assert.equal(res.status, 201);
    return (await res.json()).request.id;
  };
  const stored = async (id) => db.prepare("SELECT status, decision_reason FROM borrow_requests WHERE id = ?").get(id);
  return { call, student, admin, request, stored, signup };
}

test("the trimmed reason is saved and shows in the admin's Cancelled list and the student's own view", async (t) => {
  const { call, student, admin, request, stored } = await start(t);
  const id = await request();
  const res = await call("POST", `/api/borrow-requests/${id}/cancel`, { reason: "  Exam moved online  " }, student.cookie);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).request.decisionReason, "Exam moved online");
  assert.deepEqual(await stored(id), { status: "cancelled", decision_reason: "Exam moved online" });

  const list = await (await call("GET", "/api/admin/borrow-requests?status=cancelled", undefined, admin.cookie)).json();
  const row = list.requests.find((r) => r.id === id);
  assert.equal(row.decisionReason, "Exam moved online");
});

test("no reason, null or only spaces cancels with no reason stored", async (t) => {
  const { call, student, request, stored } = await start(t);
  for (const body of [{}, { reason: null }, { reason: "   " }]) {
    const id = await request();
    const res = await call("POST", `/api/borrow-requests/${id}/cancel`, body, student.cookie);
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.deepEqual(await stored(id), { status: "cancelled", decision_reason: null });
  }
});

test("a reason that is too long, not text or has control characters is refused and the request stays pending", async (t) => {
  const { call, student, request, stored } = await start(t);
  const id = await request();
  for (const reason of ["x".repeat(301), 42, ["a"], { text: "a" }, "line one\u0007bell"]) {
    const res = await call("POST", `/api/borrow-requests/${id}/cancel`, { reason }, student.cookie);
    assert.equal(res.status, 400, JSON.stringify(reason));
    assert.ok((await res.json()).fields.reason);
    assert.deepEqual(await stored(id), { status: "pending", decision_reason: null });
  }
  const exact = await call("POST", `/api/borrow-requests/${id}/cancel`, { reason: "y".repeat(300) }, student.cookie);
  assert.equal(exact.status, 200);
  assert.equal((await stored(id)).decision_reason, "y".repeat(300));
});

test("a second cancel is refused and does not overwrite the first reason", async (t) => {
  const { call, student, request, stored } = await start(t);
  const id = await request();
  assert.equal((await call("POST", `/api/borrow-requests/${id}/cancel`, { reason: "First" }, student.cookie)).status, 200);
  assert.equal((await call("POST", `/api/borrow-requests/${id}/cancel`, { reason: "Second" }, student.cookie)).status, 409);
  assert.equal((await stored(id)).decision_reason, "First");
});

test("another student cannot cancel the request or plant a reason on it", async (t) => {
  const { call, request, stored, signup } = await start(t);
  const other = await signup("chea.vanna");
  const id = await request();
  const res = await call("POST", `/api/borrow-requests/${id}/cancel`, { reason: "Not mine" }, other.cookie);
  assert.equal(res.status, 404);
  assert.deepEqual(await stored(id), { status: "pending", decision_reason: null });
});
