// SCRUM-29 review round 1: adversarial checks on the CSV "Condition" column.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { CONDITION_LABELS } from "../../../shared/rules.js";

const CARD_COLUMNS = ["Request ID", "Item", "Asset ID", "Borrower", "Email", "Borrow date", "Due date", "Returned date", "Status", "Condition"];

// A real RFC 4180 parser, so quoted commas, quotes and line breaks are not miscounted as columns.
function parseCsv(body) {
  const records = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') {
      assert.equal(cell, "", `a quote may only open a cell (offset ${i})`);
      quoted = true;
    } else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\r" && body[i + 1] === "\n") { row.push(cell); records.push(row); row = []; cell = ""; i++; }
    else {
      assert.ok(c !== "\r" && c !== "\n", `bare line break outside quotes at offset ${i}`);
      cell += c;
    }
  }
  assert.equal(quoted, false, "no quote is left open");
  assert.equal(row.length + cell.length, 0, "the file ends with CRLF");
  return records;
}

async function start(t) {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.close();
  });
  const root = `http://127.0.0.1:${server.address().port}`;
  const signup = async (email) => {
    const res = await fetch(`${root}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "goodpass1" }),
    });
    assert.equal(res.status, 201);
    return { id: (await res.json()).user.id, cookie: res.headers.get("set-cookie").split(";")[0] };
  };
  const admin = await signup("pich.vanna@cadt.edu.kh");
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);

  const user = async (email, fullName, role = "student") =>
    Number((await db.prepare("INSERT INTO users (email, full_name, role, password_hash) VALUES (?, ?, ?, 'x') RETURNING id").run(email, fullName, role)).lastInsertRowid);
  const item = async (name, accessories = []) =>
    Number((await db.prepare("INSERT INTO equipment (name, category, quantity, accessories) VALUES (?, 'Lab', 50, ?::jsonb) RETURNING id").run(name, JSON.stringify(accessories))).lastInsertRowid);
  const loan = async (itemId, userId, date, status) =>
    Number((await db.prepare(
      `INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, status, returned_at)
       VALUES (?, ?, ?, (?::date + 7)::text, ?, ?) RETURNING id`,
    ).run(itemId, userId, date, date, status, status === "returned" ? `${date}T09:30:00.000Z` : null)).lastInsertRowid);
  const record = (requestId, condition, notes = null, processedBy = admin.id) =>
    db.prepare(
      `INSERT INTO return_records (request_id, returned_at, condition, notes, processed_by, equipment_status)
       VALUES (?, '2026-10-20T03:00:00.000Z', ?, ?, ?, 'AVAILABLE')`,
    ).run(requestId, condition, notes, processedBy);

  const call = (path, cookie = admin.cookie, init = {}) => fetch(`${root}${path}`, { ...init, headers: { cookie, ...init.headers } });
  const csv = async (query) => {
    const res = await call(`/api/admin/borrow-requests/export.csv?${query}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(res.status, 200, `${query}: ${bytes}`);
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 byte order mark");
    const text = bytes.subarray(3).toString("utf8");
    const [header, ...rows] = parseCsv(text);
    return { header, rows, text };
  };
  const list = async (query) => {
    const res = await call(`/api/admin/borrow-requests?${query}`);
    assert.equal(res.status, 200, query);
    return (await res.json()).requests;
  };
  const returnLoan = async (id, body) => {
    const res = await call(`/api/admin/borrow-requests/${id}/return`, admin.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, `return ${id}: ${await res.clone().text()}`);
  };
  return { db, root, admin, signup, user, item, loan, record, call, csv, list, returnLoan };
}

// What the CSV condition cell must be for a JSON row.
const expectedCondition = (r) => {
  if (!r.returnRecord) return "";
  const label = Object.hasOwn(CONDITION_LABELS, r.returnRecord.condition) ? CONDITION_LABELS[r.returnRecord.condition] : r.returnRecord.condition;
  return /^[\s​]*[=+\-@＝＋－＠]|^[\t\r]/.test(label) ? `'${label}` : label;
};

test("CR1 real returns with hostile notes: the notes never reach the CSV, every row has exactly 10 cells, labels match", async (t) => {
  const { user, item, loan, csv, list, returnLoan } = await start(t);
  // A name and item that force quoting in earlier cells, so a miscount would shift the condition column.
  const who = await user("chea.malis@student.cadt.edu.kh", "Chea \"Mali\", Sreymom");
  const kit = await item("Camera, \"Pro\" kit", ["Charger", "Bag"]);
  const notes = [
    "=HYPERLINK(\"http://evil\",\"x\"), Good",
    "line one\nline two, \"quoted\"\r\n@SUM(A1)",
    "+1,-1",
    "Good",
  ];
  const bodies = [
    { condition: "GOOD", accessoriesReturned: ["Charger", "Bag"], notes: notes[0] },
    { condition: "MINOR_DAMAGE", accessoriesReturned: ["Charger", "Bag"], notes: notes[1] },
    { condition: "DAMAGED", accessoriesReturned: ["Bag"], notes: notes[2] },
    { condition: "MISSING_ACCESSORIES", accessoriesReturned: ["Charger"], notes: notes[3] },
  ];
  const ids = [];
  for (const [i, body] of bodies.entries()) {
    const id = await loan(kit, who, `2026-11-0${i + 1}`, "approved");
    await returnLoan(id, body);
    ids.push(id);
  }
  const stillOut = await loan(kit, who, "2026-11-09", "approved");

  const { header, rows, text } = await csv("status=all");
  assert.deepEqual(header, CARD_COLUMNS);
  for (const row of rows) assert.equal(row.length, CARD_COLUMNS.length, JSON.stringify(row));
  const json = await list("status=all");
  assert.deepEqual(rows.map((r) => Number(r[0])), json.map((r) => r.id));
  for (const [i, r] of json.entries()) assert.equal(rows[i][9], expectedCondition(r), `request ${r.id}`);
  const byId = Object.fromEntries(rows.map((r) => [Number(r[0]), r]));
  assert.deepEqual(ids.map((id) => byId[id][9]), ["Good", "Minor damage", "Damaged", "Missing accessories"]);
  assert.equal(byId[stillOut][9], "");
  assert.equal(byId[stillOut][8], "approved");
  assert.equal(byId[ids[0]][3], "Chea \"Mali\", Sreymom", "full name kept whole and in order");
  for (const n of ["HYPERLINK", "line two", "@SUM", "+1,-1"]) assert.ok(!text.includes(n), `notes leaked: ${n}`);
});

test("CR1 filters: for every filter the CSV rows and conditions equal the JSON list, in order", async (t) => {
  const { user, item, loan, record, csv, list } = await start(t);
  const a = await user("sok.dara@student.cadt.edu.kh", "Sok Dara");
  const b = await user("chan.nita@cadt.edu.kh", "Chan Nita", "faculty");
  const laptop = await item("Dell Latitude laptop");
  const projector = await item("Epson projector");
  const conditions = ["GOOD", "MINOR_DAMAGE", "DAMAGED", "MISSING_ACCESSORIES"];
  const statuses = ["pending", "approved", "rejected", "returned", "cancelled"];
  let n = 0;
  for (const who of [a, b]) {
    for (const what of [laptop, projector]) {
      for (const status of statuses) {
        const day = String((n % 28) + 1).padStart(2, "0");
        const id = await loan(what, who, `2026-${n < 28 ? "10" : "11"}-${day}`, status);
        if (status === "returned" && n % 3 !== 0) await record(id, conditions[n % 4]);
        n++;
      }
    }
  }
  const queries = [
    "status=all", "", "status=returned", "status=approved", "status=pending", "status=cancelled", "status=rejected",
    "status=all&from=2026-10-10", "status=all&to=2026-10-10", "status=all&from=2026-10-05&to=2026-11-03",
    "status=returned&item=PROJ", "status=all&item=CG-0001", "status=returned&borrower=chan", "status=all&borrower=sok.dara@",
    "status=returned&from=2026-10-01&to=2026-10-31&item=laptop&borrower=Dara", "status=all&item=zzz",
  ];
  let sawCondition = 0;
  for (const q of queries) {
    const json = await list(q);
    const { header, rows } = await csv(q);
    assert.deepEqual(header, CARD_COLUMNS, q);
    assert.deepEqual(rows.map((r) => Number(r[0])), json.map((r) => r.id), q);
    for (const [i, r] of json.entries()) {
      assert.equal(rows[i].length, 10, q);
      assert.equal(rows[i][8], r.status, q);
      assert.equal(rows[i][9], expectedCondition(r), `${q} request ${r.id}`);
      if (rows[i][9]) sawCondition++;
    }
  }
  assert.ok(sawCondition > 0, "the data set includes inspected loans");
});

test("CR1 the join cannot duplicate a row: a second inspection is refused, and a deleted processor keeps the row", async (t) => {
  const { db, user, item, loan, record, csv } = await start(t);
  const who = await user("ouk.rith@student.cadt.edu.kh", "Ouk Rith");
  const tripod = await item("Tripod");
  const id = await loan(tripod, who, "2026-10-01", "returned");
  const processor = await user("men.sina@cadt.edu.kh", "Men Sina", "admin");
  await record(id, "DAMAGED", null, processor);
  await assert.rejects(record(id, "GOOD"), "return_records.request_id is unique");
  await db.prepare("DELETE FROM users WHERE id = ?").run(processor);
  const { rows } = await csv("status=all");
  assert.deepEqual(rows.map((r) => [Number(r[0]), r[9]]), [[id, "Damaged"]]);
});

test("CR1 the database refuses an unknown condition code, so the label lookup only ever sees the four codes", async (t) => {
  const { user, item, loan, record } = await start(t);
  const id = await loan(await item("Mic"), await user("lim.kanha@student.cadt.edu.kh", "Lim Kanha"), "2026-10-01", "returned");
  for (const bad of ["good", "constructor", "=1+1", ""]) await assert.rejects(record(id, bad), bad);
});

// Defense in depth: the code has a fallback for unknown codes (`?? condition`). If the CHECK is ever missing
// (an older or hand-edited table), the fallback must print the raw code, defused, never an Object.prototype member.
test("CR1 without the CHECK, an unknown code prints as itself, defused, never as a prototype member", async (t) => {
  const { db, user, item, loan, record, csv } = await start(t);
  const constraint = (await db.prepare(
    "SELECT conname FROM pg_constraint WHERE conrelid = 'return_records'::regclass AND pg_get_constraintdef(oid) LIKE '%condition%'",
  ).get()).conname;
  await db.exec(`ALTER TABLE return_records DROP CONSTRAINT ${constraint}`);
  const who = await user("seng.vuthy@student.cadt.edu.kh", "Seng Vuthy");
  const cam = await item("Webcam");
  const codes = ["=1+1", "LOST", "constructor", "toString", "__proto__", "hasOwnProperty"];
  const ids = new Map();
  for (const [i, code] of codes.entries()) {
    ids.set(code, await loan(cam, who, `2026-10-0${i + 1}`, "returned"));
    await record(ids.get(code), code);
  }
  const { rows } = await csv("status=returned");
  assert.equal(rows.length, codes.length);
  const byId = Object.fromEntries(rows.map((r) => [Number(r[0]), r]));
  for (const row of rows) assert.equal(row.length, 10);
  assert.equal(byId[ids.get("=1+1")][9], "'=1+1");
  assert.equal(byId[ids.get("LOST")][9], "LOST");
  for (const code of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(byId[ids.get(code)][9], code, `${code} must print as the raw code`);
  }
});

test("CR1 a demoted admin's session, a borrower and no session all get no CSV", async (t) => {
  const { db, admin, signup, call } = await start(t);
  const student = await signup("tep.socheata@student.cadt.edu.kh");
  const exAdmin = await signup("kong.dara@cadt.edu.kh");
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(exAdmin.id);
  assert.equal((await call("/api/admin/borrow-requests/export.csv?status=all", exAdmin.cookie)).status, 200);
  await db.prepare("UPDATE users SET role = 'faculty' WHERE id = ?").run(exAdmin.id);
  for (const [cookie, status] of [[exAdmin.cookie, 403], [student.cookie, 403], ["", 401], ["sid=forged", 401]]) {
    const res = await call("/api/admin/borrow-requests/export.csv?status=all", cookie);
    const body = await res.text();
    assert.equal(res.status, status, cookie);
    assert.ok(!body.includes("Condition") && !res.headers.get("content-type").includes("csv"), cookie);
  }
  assert.equal((await call("/api/admin/borrow-requests/export.csv?status=all", admin.cookie)).status, 200);
});
