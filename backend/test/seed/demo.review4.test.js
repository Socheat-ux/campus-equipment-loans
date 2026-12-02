// Review round 4 of the demo seed (SCRUM-74): the shared returnNotice text. New cases only; nothing repeats earlier seedDemo files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { returnNotice } from "../../routes/adminBorrowRequests.js";
import { MESSAGE_MAX } from "../../routes/notifications.js";
import { DEMO_REQUESTS, seedDemo } from "../../scripts/seed-demo.js";
import { addDaysISO, BORROW_MAX_DAYS, EQUIPMENT_NAME_MAX, RETURN_CONDITIONS, todayISO } from "../../../shared/rules.js";

const PASSWORD = "reviewFour74x";

test("review4: for every condition, on items with awkward names, the route's notice is exactly returnNotice and fits the notice limit", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  await seedDemo(db, PASSWORD);
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const root = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${root}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "chan.sokha@cadt.edu.kh", password: PASSWORD }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const student = (await db.prepare("SELECT id FROM users WHERE email = 'sok.dara@student.cadt.edu.kh'").get()).id;
  const today = todayISO();
  // $& and $1 would expand if a replace() ever crept in; the long name tests the 300-character notice limit.
  const names = ["Cable $& $1 \"quoted\" 'single'", "កាមេរ៉ា Khmer camera", "N".repeat(EQUIPMENT_NAME_MAX)];
  const bodies = [
    ...RETURN_CONDITIONS.map((condition) => ({ condition, accessoriesReturned: condition === "MISSING_ACCESSORIES" ? [] : ["Strap"] })),
    undefined, // an older client's empty body, recorded as GOOD
  ];
  for (const name of names) {
    const { lastInsertRowid: eid } = await db.prepare("INSERT INTO equipment (name, category, quantity, accessories) VALUES (?, 'Other', 9, '[\"Strap\"]'::jsonb) RETURNING id").run(name);
    for (const body of bodies) {
      const { lastInsertRowid: rid } = await db.prepare(
        "INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, purpose, status, created_at) VALUES (?, ?, ?, ?, 'Notice check', 'approved', ?) RETURNING id",
      ).run(eid, student, today, addDaysISO(today, BORROW_MAX_DAYS), new Date(Date.now() - 60000).toISOString());
      const res = await fetch(`${root}/api/admin/borrow-requests/${rid}/return`, {
        method: "POST", headers: { cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 200, `${name} ${body?.condition ?? "empty"}: ${await res.text()}`);
      // Put the item back on the shelf so the next loan's non-GOOD return is not blocked by an earlier one.
      await db.prepare("UPDATE equipment SET status = 'AVAILABLE', available = quantity WHERE id = ?").run(eid);
      const { message } = await db.prepare("SELECT message FROM notifications WHERE request_id = ? AND type = 'request_returned'").get(rid);
      const condition = body?.condition ?? "GOOD";
      assert.equal(message, returnNotice(name, condition), `${name} ${condition}`);
      assert.ok(message.length <= MESSAGE_MAX, `${condition} fits`);
    }
  }
});

test("review4: on a month-end and a leap day, each seeded return notice is returnNotice for its record, goes only to the borrower, and only yesterday's is unread", async (t) => {
  for (const today of ["2026-12-31", "2028-02-29"]) {
    const db = await openDb(":memory:");
    try {
      await seedDemo(db, PASSWORD, today);
      const rows = await db.prepare(`
        SELECT r.id, r.user_id, e.name, rr.condition, rr.returned_at, n.user_id AS to_user, n.message, n.read_at, n.created_at
        FROM return_records rr JOIN borrow_requests r ON r.id = rr.request_id JOIN equipment e ON e.id = r.equipment_id
        JOIN notifications n ON n.request_id = r.id AND n.type = 'request_returned' ORDER BY rr.id`).all();
      assert.equal(rows.length, DEMO_REQUESTS.filter((r) => r.status === "returned").length, `${today}: one return notice per return, none for admins`);
      for (const r of rows) {
        assert.equal(r.to_user, r.user_id, `${today} ${r.condition}: borrower only`);
        assert.equal(r.message, returnNotice(r.name, r.condition), `${today} ${r.condition}`);
        assert.equal(r.created_at, r.returned_at);
        const recent = r.returned_at >= `${addDaysISO(today, -2)}T00:00:00.000Z`;
        assert.equal(r.read_at, recent ? null : r.created_at, `${today} ${r.condition}: read state`);
      }
      assert.deepEqual(rows.filter((r) => r.read_at === null).map((r) => r.condition), ["MINOR_DAMAGE"], `${today}: the bell's new return is the damaged cable`);
      const texts = new Set(rows.map((r) => r.message));
      assert.equal(texts.size, 4 - 1, `${today}: MINOR_DAMAGE and DAMAGED share the maintenance text, the rest differ`);
    } finally {
      await db.close();
    }
  }
});
