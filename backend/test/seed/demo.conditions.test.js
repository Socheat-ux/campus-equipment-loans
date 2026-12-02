// SCRUM-74: the demo data has a return in each inspection condition (SCRUM-26), and the admin overview has something to show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { seedDemo } from "../../scripts/seed-demo.js";
import { EQUIPMENT_STATUS_BY_CONDITION, RETURN_CONDITIONS, todayISO } from "../../../shared/rules.js";

const PASSWORD = "demoPass2026";

test("one returned loan per condition, each with the equipment status and accessories the return route would record", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  await seedDemo(db, PASSWORD, "2026-12-03");
  const records = await db.prepare(
    `SELECT rr.condition, rr.equipment_status, rr.accessories_returned, rr.accessories_missing, rr.notes, rr.returned_at, rr.processed_by,
            r.status, r.returned_at AS request_returned_at, e.name, e.status AS shelf_status, u.role AS processor_role
     FROM return_records rr JOIN borrow_requests r ON r.id = rr.request_id JOIN equipment e ON e.id = r.equipment_id
     LEFT JOIN users u ON u.id = rr.processed_by ORDER BY rr.id`,
  ).all();
  assert.deepEqual(records.map((r) => r.condition).sort(), [...RETURN_CONDITIONS].sort(), "each condition exactly once");
  const returned = (await db.prepare("SELECT COUNT(*)::int AS n FROM borrow_requests WHERE status = 'returned'").get()).n;
  assert.equal(returned, records.length, "every returned loan has an inspection record, and only returned loans do");
  for (const r of records) {
    assert.equal(r.status, "returned");
    assert.equal(r.equipment_status, EQUIPMENT_STATUS_BY_CONDITION[r.condition], r.condition);
    assert.equal(r.returned_at, r.request_returned_at, "the record and the request agree on the return time");
    assert.equal(r.processor_role, "admin", "an administrator inspected it");
    assert.equal(r.shelf_status, "AVAILABLE", "repaired since, so the demo can still lend it");
  }
  const missing = records.find((r) => r.condition === "MISSING_ACCESSORIES");
  const asArray = (v) => (typeof v === "string" ? JSON.parse(v) : v);
  assert.deepEqual(asArray(missing.accessories_missing), ["USB cable"]);
  assert.deepEqual(asArray(missing.accessories_returned), ["Jumper wire set"]);
  for (const r of records.filter((x) => x.condition !== "MISSING_ACCESSORIES")) assert.deepEqual(asArray(r.accessories_missing), [], r.condition);
});

test("with the seed loaded today, every admin overview count is above zero", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  const today = todayISO(); // the overview reads the real clock, so the seed must use the same day
  await seedDemo(db, PASSWORD, today);
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const root = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${root}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "chan.sokha@cadt.edu.kh", password: PASSWORD }),
  });
  assert.equal(login.status, 200);
  const res = await fetch(`${root}/api/admin/overview`, { headers: { cookie: login.headers.get("set-cookie").split(";")[0] } });
  assert.equal(res.status, 200);
  const { counts, topItems } = await res.json();
  for (const [name, n] of Object.entries(counts)) assert.ok(n > 0, `${name} is ${n}`);
  // Top items count loans that started this month. The newest loans start one and two days back, so on the first two days of a
  // month the list can be empty; on the demo day (Dec 3) it is not.
  if (Number(today.slice(8)) >= 3) assert.ok(topItems.length > 0, "top items list has entries");
});
