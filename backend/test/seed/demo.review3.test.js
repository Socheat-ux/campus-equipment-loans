// Review round 3 of the demo seed (SCRUM-74): the four inspected returns. New cases only; nothing here repeats the
// earlier seedDemo*.test.js files. Every db and server is closed by t.after.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { DEMO_ACCOUNTS, DEMO_EQUIPMENT, DEMO_REQUESTS, seedDemo } from "../../scripts/seed-demo.js";
import {
  addDaysISO, BORROW_MAX_DAYS, displayName, equipmentInput, EQUIPMENT_STATUS_BY_CONDITION, RETURN_CONDITIONS, returnInspectionInput, todayISO,
} from "../../../shared/rules.js";

const PASSWORD = "reviewThree73";
const arr = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const ppDate = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Phnom_Penh" });
const ppDateTime = (iso) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Phnom_Penh", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

async function seeded(t, today) {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  await seedDemo(db, PASSWORD, today);
  return db;
}

async function serve(t, db) {
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, cookie, body) => {
    const res = await fetch(root + path, {
      method,
      headers: { cookie: cookie ?? "", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : undefined, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };
  const login = async (email) => {
    const res = await call("POST", "/api/auth/login", undefined, { email, password: PASSWORD });
    assert.equal(res.status, 200, `login ${email}`);
    return res.cookie;
  };
  return { call, login };
}

const seededReturns = (db) => db.prepare(`
  SELECT r.id, r.user_id, r.equipment_id, r.borrow_date, r.return_date, r.returned_at AS request_returned_at, r.decided_at, r.created_at AS asked_at,
         e.name, e.quantity, e.accessories, rr.id AS rr_id, rr.condition, rr.accessories_returned, rr.accessories_missing, rr.notes,
         rr.processed_by, rr.equipment_status, rr.returned_at, rr.created_at AS rr_created, rr.updated_at AS rr_updated, pu.email AS processor_email
  FROM return_records rr JOIN borrow_requests r ON r.id = rr.request_id JOIN equipment e ON e.id = r.equipment_id
  JOIN users pu ON pu.id = rr.processed_by ORDER BY rr.id`).all();

// A copy of a seeded returned loan, put back on loan today, so the real route can inspect the same item with the same inputs.
async function twinLoan(db, row, today) {
  const { lastInsertRowid: id } = await db.prepare(
    `INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, purpose, status, created_at, decided_by, decided_at)
     VALUES (?, ?, ?, ?, 'Twin for the route check', 'approved', ?, ?, ?) RETURNING id`,
  ).run(row.equipment_id, row.user_id, today, addDaysISO(today, BORROW_MAX_DAYS), new Date(Date.now() - 60000).toISOString(), row.processed_by, new Date(Date.now() - 30000).toISOString());
  await db.prepare("UPDATE equipment SET available = available - 1 WHERE id = ?").run(row.equipment_id);
  return id;
}

const bodyFrom = (row) => ({ condition: row.condition, accessoriesReturned: arr(row.accessories_returned), notes: row.notes ?? "" });

test("review3: the real return route, given each seeded inspection, writes the same record (condition, accessories, notes, admin, status)", async (t) => {
  const today = todayISO(); // the route stamps the real clock
  const db = await seeded(t, today);
  const { call, login } = await serve(t, db);
  const rows = await seededReturns(db);
  assert.deepEqual(rows.map((r) => r.condition).sort(), [...RETURN_CONDITIONS].sort());
  for (const row of rows) {
    // The shared validator the route runs accepts the seeded inspection as is and normalises it to the stored lists.
    const check = returnInspectionInput(bodyFrom(row), arr(row.accessories));
    assert.deepEqual(check.fields, {}, `${row.condition} passes the route's validator`);
    assert.deepEqual(check.value.accessoriesReturned, arr(row.accessories_returned), row.condition);
    assert.deepEqual(check.value.accessoriesMissing, arr(row.accessories_missing), row.condition);
    assert.equal(check.value.notes, row.notes, row.condition);

    const twin = await twinLoan(db, row, today);
    const res = await call("POST", `/api/admin/borrow-requests/${twin}/return`, await login(row.processor_email), bodyFrom(row));
    assert.equal(res.status, 200, `${row.condition}: ${res.text}`);
    const made = await db.prepare("SELECT * FROM return_records WHERE request_id = ?").get(twin);
    for (const key of ["condition", "notes", "processed_by", "equipment_status"]) assert.equal(made[key], row[key], `${row.condition} ${key}`);
    assert.deepEqual(arr(made.accessories_returned), arr(row.accessories_returned), `${row.condition} returned list`);
    assert.deepEqual(arr(made.accessories_missing), arr(row.accessories_missing), `${row.condition} missing list`);
    assert.equal(typeof made.returned_at, typeof row.returned_at);
    assert.match(row.returned_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "same ISO shape the route writes");
  }
  // Equipment accessories pass the equipment form's own validator.
  for (const e of DEMO_EQUIPMENT) {
    assert.deepEqual(equipmentInput({ ...e, status: "AVAILABLE" }).fields, {}, e.name);
  }
});

test("review3: each seeded return notice is the text the return route writes for that condition", async (t) => {
  const today = todayISO();
  const db = await seeded(t, today);
  const { call, login } = await serve(t, db);
  const mismatches = [];
  for (const row of await seededReturns(db)) {
    const seededNotice = await db.prepare("SELECT message FROM notifications WHERE request_id = ? AND type = 'request_returned' AND user_id = ?").all(row.id, row.user_id);
    assert.equal(seededNotice.length, 1, `${row.condition}: one return notice for the borrower`);
    const twin = await twinLoan(db, row, today);
    const res = await call("POST", `/api/admin/borrow-requests/${twin}/return`, await login(row.processor_email), bodyFrom(row));
    assert.equal(res.status, 200, res.text);
    const appNotice = await db.prepare("SELECT message FROM notifications WHERE request_id = ? AND type = 'request_returned'").get(twin);
    if (appNotice.message !== seededNotice[0].message) mismatches.push(`${row.condition}: seed "${seededNotice[0].message}" vs app "${appNotice.message}"`);
  }
  assert.deepEqual(mismatches, [], "the bell shows what the app would have written");
});

test("review3: a reset after live returns, a status change and an accessory edit restores every row, return_records included, ids from 1", async (t) => {
  const today = todayISO();
  const db = await seeded(t, today);
  const dump = async () => {
    const out = {};
    for (const table of ["equipment", "borrow_requests", "return_records", "notifications"]) out[table] = await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    return JSON.stringify(out);
  };
  const before = await dump();
  const { call, login } = await serve(t, db);
  const admin = await login("pich.sopheap@cadt.edu.kh");
  const loanOf = async (item) => (await db.prepare(
    "SELECT r.id, e.id AS eid FROM borrow_requests r JOIN equipment e ON e.id = r.equipment_id WHERE e.name = ? AND r.status = 'approved'").get(item));
  const projector = await loanOf("Epson EB-X49 Projector");
  assert.equal((await call("POST", `/api/admin/borrow-requests/${projector.id}/return`, admin, { condition: "DAMAGED", accessoriesReturned: [], notes: "Live" })).status, 200);
  const arduino = await loanOf("Arduino Uno Starter Kit");
  assert.equal((await call("POST", `/api/admin/borrow-requests/${arduino.id}/return`, admin, { condition: "MISSING_ACCESSORIES", accessoriesReturned: [] })).status, 200);
  const edit = await call("PUT", `/api/equipment/${arduino.eid}`, admin, { name: "Arduino Uno Starter Kit", category: "Lab", quantity: 9, accessories: ["Only one"], status: "MAINTENANCE" });
  assert.equal(edit.status, 200, edit.text);
  assert.notEqual(await dump(), before);

  await seedDemo(db, PASSWORD, today);
  assert.equal(await dump(), before);
  assert.equal((await db.prepare("SELECT MIN(id)::int AS m, COUNT(*)::int AS n FROM return_records").get()).m, 1);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM return_records").get()).n, 4);
});

test("review3: after seeding, the demo flow works: approve projector and camera, inspect the on-loan Arduino, clear it, borrow it again", async (t) => {
  const today = todayISO();
  const db = await seeded(t, today);
  const { call, login } = await serve(t, db);
  const admin = await login("chan.sokha@cadt.edu.kh");
  const pendingFor = async (item) => (await db.prepare(
    "SELECT r.id FROM borrow_requests r JOIN equipment e ON e.id = r.equipment_id WHERE e.name = ? AND r.status = 'pending'").get(item)).id;
  const item = async (name) => db.prepare("SELECT * FROM equipment WHERE name = ?").get(name);

  for (const name of ["Epson EB-X49 Projector", "Sony ZV-E10 Camera"]) {
    const before = await item(name);
    const res = await call("POST", `/api/admin/borrow-requests/${await pendingFor(name)}/approve`, admin, {});
    assert.equal(res.status, 200, `${name}: ${res.text}`);
    assert.equal((await item(name)).available, before.available - 1, name);
  }
  assert.equal((await item("Epson EB-X49 Projector")).available, 0, "both projectors are now out");

  // The on-loan Arduino: a GOOD return that leaves a listed accessory behind is refused, and nothing changes.
  const kit = await item("Arduino Uno Starter Kit");
  const loan = (await db.prepare("SELECT id FROM borrow_requests WHERE equipment_id = ? AND status = 'approved'").get(kit.id)).id;
  const bad = await call("POST", `/api/admin/borrow-requests/${loan}/return`, admin, { condition: "GOOD", accessoriesReturned: ["USB cable"] });
  assert.equal(bad.status, 400, bad.text);
  assert.equal((await db.prepare("SELECT status FROM borrow_requests WHERE id = ?").get(loan)).status, "approved");

  // The admin list offers the kit's accessories, so the inspection form has boxes to tick.
  const onLoan = (await call("GET", "/api/admin/borrow-requests?status=approved&item=Arduino", admin)).json.requests;
  assert.deepEqual(onLoan.map((r) => r.accessories), [["USB cable", "Jumper wire set"]]);

  const ok = await call("POST", `/api/admin/borrow-requests/${loan}/return`, admin, { condition: "MISSING_ACCESSORIES", accessoriesReturned: ["USB cable"], notes: "Jumpers lost." });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.json.request.returnRecord.accessoriesMissing, ["Jumper wire set"]);
  assert.equal(ok.json.request.returnRecord.equipmentStatus, "INSPECTION_REQUIRED");
  assert.equal(ok.json.request.returnRecord.processorName, displayName("chan.sokha@cadt.edu.kh"));
  const afterReturn = await item("Arduino Uno Starter Kit");
  assert.equal(afterReturn.status, "INSPECTION_REQUIRED");
  assert.equal(afterReturn.available, 0);

  const student = await login("phan.rithy@student.cadt.edu.kh");
  const blocked = await call("POST", "/api/borrow-requests", student, { equipmentId: kit.id, borrowDate: addDaysISO(today, 1), purpose: "Kit while inspected" });
  assert.notEqual(blocked.status, 201, "cannot request an item under inspection");

  const cleared = await call("PUT", `/api/equipment/${kit.id}`, admin, { name: kit.name, category: kit.category, quantity: kit.quantity, accessories: arr(kit.accessories), status: "AVAILABLE" });
  assert.equal(cleared.status, 200, cleared.text);
  assert.equal(cleared.json.equipment.available, kit.quantity, "no Arduino on loan any more, so all are back");
  const again = await call("POST", "/api/borrow-requests", student, { equipmentId: kit.id, borrowDate: addDaysISO(today, 1), purpose: "Kit after inspection" });
  assert.equal(again.status, 201, again.text);

  // Stock rule on every item: an AVAILABLE item shelves quantity minus loans; any other status shelves none.
  const drift = await db.prepare(`SELECT e.name FROM equipment e WHERE e.available <> CASE WHEN e.status = 'AVAILABLE'
    THEN e.quantity - (SELECT COUNT(*) FROM borrow_requests r WHERE r.equipment_id = e.id AND r.status = 'approved') ELSE 0 END`).all();
  assert.deepEqual(drift, []);
});

test("review3: the returns page API, the borrower's own list and the CSV show each seeded inspection", async (t) => {
  const today = todayISO();
  const db = await seeded(t, today);
  const { call, login } = await serve(t, db);
  const admin = await login("pich.sopheap@cadt.edu.kh");
  const listed = await call("GET", "/api/admin/borrow-requests?status=returned", admin);
  assert.equal(listed.status, 200);
  assert.equal(listed.json.counts.returned, 4);
  const byCondition = Object.fromEntries(listed.json.requests.map((r) => [r.returnRecord?.condition, r]));
  assert.deepEqual(Object.keys(byCondition).sort(), [...RETURN_CONDITIONS].sort(), "every returned row carries its inspection");
  for (const spec of DEMO_REQUESTS.filter((r) => r.status === "returned")) {
    const row = byCondition[spec.condition];
    assert.equal(row.equipmentName, spec.item);
    assert.equal(row.requesterEmail.split("@")[0], spec.who);
    assert.equal(row.returnRecord.processorName, displayName(DEMO_ACCOUNTS.find((a) => a.email.startsWith(`${spec.by}@`)).email));
    assert.equal(row.returnRecord.equipmentStatus, EQUIPMENT_STATUS_BY_CONDITION[spec.condition]);
    assert.equal(row.returnRecord.notes, spec.notes ?? null);
    assert.equal(row.returnRecord.returnedAt, row.returnedAt);
    const listedAcc = row.accessories ?? [];
    assert.deepEqual([...row.returnRecord.accessoriesReturned, ...row.returnRecord.accessoriesMissing].sort(), [...listedAcc].sort(), spec.condition);
  }
  // The borrower sees the condition, the status and what was missing on My requests.
  const sreymom = await call("GET", "/api/borrow-requests", await login("ly.sreymom@student.cadt.edu.kh"));
  const kit = (sreymom.json.requests ?? sreymom.json).find((r) => r.status === "returned");
  assert.equal(kit.returnCondition, "MISSING_ACCESSORIES");
  assert.equal(kit.equipmentStatus, "INSPECTION_REQUIRED");
  assert.deepEqual(kit.accessoriesMissing, ["USB cable"]);
  const bopha = await call("GET", "/api/borrow-requests", await login("heng.bopha@cadt.edu.kh"));
  const cable = (bopha.json.requests ?? bopha.json).find((r) => r.status === "returned");
  assert.equal(cable.returnCondition, "MINOR_DAMAGE");
  assert.equal(cable.inspectionNotes, "Connector slightly bent.");
  // Filters reach the inspected rows; the CSV lists the same four with the Phnom Penh return time.
  const one = await call("GET", "/api/admin/borrow-requests?status=returned&item=projector", admin);
  assert.deepEqual(one.json.requests.map((r) => r.returnRecord.condition), ["DAMAGED"]);
  const csv = await call("GET", "/api/admin/borrow-requests/export.csv?status=returned", admin);
  const lines = csv.text.replace(/^﻿/, "").trim().split("\r\n");
  assert.equal(lines.length, 5);
  for (const r of listed.json.requests) {
    assert.ok(lines.some((l) => l.startsWith(`${r.id},`) && l.includes(`,${ppDateTime(r.returnedAt)},returned`)), `CSV row for ${r.id}`);
  }
});

test("review3: on any day, each return sits between approval and due date, its record and notice share its time, and no item was ever over-lent", async (t) => {
  for (const today of ["2026-12-03", "2027-01-01", "2028-02-29", "2026-03-01", "2026-11-30"]) {
    const db = await openDb(":memory:");
    try {
      await seedDemo(db, PASSWORD, today);
      for (const r of await seededReturns(db)) {
        const back = ppDate(r.returned_at);
        assert.ok(r.borrow_date <= back && back <= r.return_date, `${today} ${r.condition}: ${r.borrow_date} <= ${back} <= ${r.return_date}`);
        assert.ok(back < today, `${today} ${r.condition}: returned before the seed day`);
        assert.ok(r.asked_at < r.decided_at && r.decided_at < r.returned_at, `${today} ${r.condition}: asked, approved, returned in order`);
        assert.equal(r.request_returned_at, r.returned_at);
        assert.equal(r.rr_created, r.returned_at);
        assert.equal(r.rr_updated, r.returned_at);
        const notice = await db.prepare("SELECT created_at FROM notifications WHERE request_id = ? AND type = 'request_returned'").get(r.id);
        assert.equal(notice.created_at, r.returned_at, `${today} ${r.condition}: notice at the return time`);
      }
      // Every day from the first approval to today, copies out on loan never exceed the item's quantity.
      const loans = await db.prepare(`SELECT r.equipment_id, e.name, e.quantity, r.status, r.decided_at, r.returned_at FROM borrow_requests r JOIN equipment e ON e.id = r.equipment_id
        WHERE r.status IN ('approved', 'returned') OR (r.status = 'cancelled' AND r.decided_by IS NOT NULL)`).all();
      for (let d = addDaysISO(today, -40); d <= today; d = addDaysISO(d, 1)) {
        const out = {};
        for (const l of loans) {
          const start = ppDate(l.decided_at);
          const end = l.status === "returned" ? ppDate(l.returned_at) : l.status === "approved" ? today : start;
          if (start <= d && d <= end) out[l.name] = (out[l.name] ?? 0) + 1;
        }
        for (const [name, n] of Object.entries(out)) {
          const q = loans.find((l) => l.name === name).quantity;
          assert.ok(n <= q, `${today}: ${name} had ${n} out of ${q} on ${d}`);
        }
      }
    } finally {
      await db.close();
    }
  }
});

test("review3: the catalogue shows every seeded item borrowable with the right shelf count, so 'repaired since' holds on every screen", async (t) => {
  const today = todayISO();
  const db = await seeded(t, today);
  const { call, login } = await serve(t, db);
  const list = await call("GET", "/api/equipment", await login("noun.sovann@student.cadt.edu.kh"));
  assert.equal(list.status, 200);
  const items = list.json.equipment ?? list.json;
  const loans = Object.fromEntries((await db.prepare("SELECT equipment_id, COUNT(*)::int AS n FROM borrow_requests WHERE status = 'approved' GROUP BY equipment_id").all()).map((r) => [r.equipment_id, r.n]));
  for (const e of items) {
    assert.equal(e.status, "AVAILABLE", e.name);
    assert.equal(e.available, e.quantity - (loans[e.id] ?? 0), e.name);
    assert.deepEqual(e.accessories, DEMO_EQUIPMENT.find((x) => x.name === e.name).accessories ?? [], e.name);
  }
});
