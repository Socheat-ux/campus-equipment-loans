// Review of SCRUM-49 (student cancel reason) and SCRUM-51 (admin routes take JSON only): adversarial cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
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
  const port = server.address().port;
  const root = `http://127.0.0.1:${port}`;
  const json = (method, path, body, cookie) =>
    fetch(`${root}${path}`, { method, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  // Raw socket, so header spelling, empty values and chunked bodies reach the server exactly as written.
  const rawHttp = (path, headerLines, body = "") =>
    new Promise((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1");
      let out = "";
      socket.on("data", (d) => (out += d));
      socket.on("end", () => resolve(Number(out.split(" ")[1])));
      socket.on("error", reject);
      socket.write(`POST ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${headerLines.map((h) => `${h}\r\n`).join("")}\r\n${body}`);
    });
  const signup = async (name) => {
    const res = await json("POST", "/api/auth/signup", { email: `${name}@student.cadt.edu.kh`, password: "goodpass1" });
    assert.equal(res.status, 201);
    const { user } = await res.json();
    return { cookie: res.headers.get("set-cookie").split(";")[0], id: user.id };
  };
  const student = await signup("keo.sokha");
  const other = await signup("lim.vanna");
  const admin = await signup("mao.rith");
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
  const equipmentId = Number(
    (await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Mic', 'Audio', 9) RETURNING id").run()).lastInsertRowid,
  );
  let day = 1;
  const request = async (who = student) => {
    // One pending request per item per user, so make a new item each time.
    const eq = Number(
      (await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES (?, 'Audio', 9) RETURNING id").run(`Mic ${day}`)).lastInsertRowid,
    );
    const res = await json("POST", "/api/borrow-requests", { equipmentId: eq, borrowDate: addDaysISO(todayISO(), (day++ % 5) + 1), purpose: "Talk" }, who.cookie);
    assert.equal(res.status, 201);
    return (await res.json()).request.id;
  };
  const row = (id) => db.prepare("SELECT status, decision_reason, decided_by FROM borrow_requests WHERE id = ?").get(id);
  return { db, root, json, rawHttp, student, other, admin, request, row, equipmentId };
}

test("49: non-string reasons in a real JSON body are refused and the request stays pending", async (t) => {
  const { json, student, request, row } = await start(t);
  const id = await request();
  for (const reason of [{ toString: "x" }, ["Exam"], 42, true, 0, false, { length: 1 }]) {
    const res = await json("POST", `/api/borrow-requests/${id}/cancel`, { reason }, student.cookie);
    assert.equal(res.status, 400, JSON.stringify(reason));
  }
  assert.deepEqual(await row(id), { status: "pending", decision_reason: null, decided_by: null });
});

test("49: a top-level JSON array body cancels with no reason (reason is simply absent)", async (t) => {
  const { json, student, request, row } = await start(t);
  const id = await request();
  const res = await json("POST", `/api/borrow-requests/${id}/cancel`, ["Exam moved"], student.cookie);
  assert.equal(res.status, 200);
  assert.deepEqual(await row(id), { status: "cancelled", decision_reason: null, decided_by: null });
});

test("49: emoji count as two units, so 150 emoji fit and 151 do not; frontend uses the same .length", async (t) => {
  const { json, student, request, row } = await start(t);
  const a = await request();
  assert.equal((await json("POST", `/api/borrow-requests/${a}/cancel`, { reason: "😀".repeat(151) }, student.cookie)).status, 400);
  assert.equal((await json("POST", `/api/borrow-requests/${a}/cancel`, { reason: "😀".repeat(150) }, student.cookie)).status, 200);
  assert.equal((await row(a)).decision_reason, "😀".repeat(150));
});

test("49: huge surrounding whitespace (incl. U+2028, NBSP, BOM) is trimmed; all-whitespace saves null", async (t) => {
  const { json, student, request, row } = await start(t);
  const a = await request();
  const pad = "   ﻿".repeat(400);
  assert.equal((await json("POST", `/api/borrow-requests/${a}/cancel`, { reason: `${pad}Sick${pad}` }, student.cookie)).status, 200);
  assert.equal((await row(a)).decision_reason, "Sick");
  const b = await request();
  assert.equal((await json("POST", `/api/borrow-requests/${b}/cancel`, { reason: pad }, student.cookie)).status, 200);
  assert.equal((await row(b)).decision_reason, null);
});

test("49: NUL, ESC and DEL-free control chars are refused; tab and newline inside are kept", async (t) => {
  const { json, student, request, row } = await start(t);
  const id = await request();
  for (const bad of ["a\u0000b", "a\u001bb", "a\u0007b", "a\u000bb"]) {
    assert.equal((await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: bad }, student.cookie)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await row(id)).status, "pending");
  assert.equal((await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: "line1\n\tline2" }, student.cookie)).status, 200);
  assert.equal((await row(id)).decision_reason, "line1\n\tline2");
});

test("49: another student cannot cancel or write a reason onto someone else's request", async (t) => {
  const { json, other, request, row } = await start(t);
  const id = await request();
  const res = await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: "hijack" }, other.cookie);
  assert.equal(res.status, 404);
  assert.deepEqual(await row(id), { status: "pending", decision_reason: null, decided_by: null });
});

test("49: a bad reason on an already cancelled request answers 409 and never overwrites the saved reason", async (t) => {
  const { json, student, request, row } = await start(t);
  const id = await request();
  assert.equal((await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: "First" }, student.cookie)).status, 200);
  assert.equal((await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: "Second" }, student.cookie)).status, 409);
  assert.equal((await row(id)).decision_reason, "First");
});

test("49: the student's reason reaches the admin Cancelled list only, decided_by stays null, CSV has no reason", async (t) => {
  const { root, json, student, admin, request, row } = await start(t);
  const id = await request();
  assert.equal((await json("POST", `/api/borrow-requests/${id}/cancel`, { reason: "=HYPERLINK(\"x\")" }, student.cookie)).status, 200);
  assert.equal((await row(id)).decided_by, null);
  const list = await (await fetch(`${root}/api/admin/borrow-requests?status=cancelled`, { headers: { cookie: admin.cookie } })).json();
  assert.equal(list.requests.find((r) => r.id === id).decisionReason, "=HYPERLINK(\"x\")");
  const csv = await (await fetch(`${root}/api/admin/borrow-requests/export.csv`, { headers: { cookie: admin.cookie } })).text();
  assert.ok(!csv.includes("HYPERLINK"));
});

test("51: JSON-like vendor types are refused, as are empty and blank Content-Type values", async (t) => {
  const { rawHttp, admin, request, row } = await start(t);
  const id = await request();
  for (const type of ["application/json-patch+json", "application/vnd.api+json", "application/merge-patch+json", "text/json", "", " ", "application/json, text/plain"]) {
    const status = await rawHttp(`/api/admin/borrow-requests/${id}/approve`, [`Cookie: ${admin.cookie}`, `Content-Type: ${type}`, "Content-Length: 2"], "{}");
    assert.equal(status, 415, JSON.stringify(type));
  }
  assert.equal((await row(id)).status, "pending");
});

test("51: odd spellings of JSON are accepted and parsed the same way express.json parses them", async (t) => {
  const { rawHttp, admin, request, row } = await start(t);
  const a = await request();
  const b = await request();
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${a}/approve`, [`Cookie: ${admin.cookie}`, "Content-Type:    APPLICATION/JSON  ", "Content-Length: 2"], "{}"), 200);
  const body = JSON.stringify({ reason: "Booked" });
  assert.equal(
    await rawHttp(`/api/admin/borrow-requests/${b}/reject`, [`Cookie: ${admin.cookie}`, "Content-Type: Application/Json; Charset=UTF-8", `Content-Length: ${body.length}`], body),
    200,
  );
  assert.equal((await row(b)).decision_reason, "Booked");
});

test("51: Content-Type JSON with Content-Length 0 passes (empty body), with no length at all it is refused", async (t) => {
  const { rawHttp, admin, request, row } = await start(t);
  const id = await request();
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${id}/approve`, [`Cookie: ${admin.cookie}`, "Content-Type: application/json"]), 415);
  assert.equal((await row(id)).status, "pending");
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${id}/approve`, [`Cookie: ${admin.cookie}`, "Content-Type: application/json", "Content-Length: 0"]), 200);
  assert.equal((await row(id)).status, "approved");
});

test("51: no Content-Type with a chunked body passes the guard, but the body is ignored (not parsed)", async (t) => {
  const { rawHttp, admin, request, row } = await start(t);
  const id = await request();
  const chunk = (s) => `${s.length.toString(16)}\r\n${s}\r\n0\r\n\r\n`;
  // reject needs a reason; the unparsed body gives none, so 400.
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${id}/reject`, [`Cookie: ${admin.cookie}`, "Transfer-Encoding: chunked"], chunk('{"reason":"x"}')), 400);
  assert.equal((await row(id)).status, "pending");
  // approve needs nothing, so it goes through: same as the allowed empty-body case.
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${id}/approve`, [`Cookie: ${admin.cookie}`, "Transfer-Encoding: chunked"], chunk("condition=DAMAGED")), 200);
  assert.equal((await row(id)).status, "approved");
});

test("51: without the admin cookie a no-Content-Type POST does nothing (the CSRF case under SameSite=Lax)", async (t) => {
  const { rawHttp, request, row } = await start(t);
  const id = await request();
  assert.equal(await rawHttp(`/api/admin/borrow-requests/${id}/approve`, ["Content-Length: 0"]), 401);
  assert.equal((await row(id)).status, "pending");
});
