// SCRUM-29: the CSV report carries the return condition recorded by SCRUM-26's inspection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { CONDITION_LABELS, RETURN_CONDITIONS } from "../../../shared/rules.js";

async function start(t) {
  const db = await openDb(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.close();
  });
  const root = `http://127.0.0.1:${server.address().port}`;
  const signup = await fetch(`${root}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "ly.sophea@cadt.edu.kh", password: "goodpass1" }),
  });
  assert.equal(signup.status, 201);
  const adminId = (await signup.json()).user.id;
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminId);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const student = Number((await db.prepare("INSERT INTO users (email, full_name, role, password_hash) VALUES ('sok.dara@student.cadt.edu.kh', 'Sok Dara', 'student', 'x') RETURNING id").run()).lastInsertRowid);
  const item = Number((await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Dell Latitude laptop', 'Laptop', 9) RETURNING id").run()).lastInsertRowid);
  const loan = async (date, status) =>
    Number((await db.prepare(
      `INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, status, returned_at)
       VALUES (?, ?, ?, (?::date + 7)::text, ?, ?) RETURNING id`,
    ).run(item, student, date, date, status, status === "returned" ? `${date}T09:30:00.000Z` : null)).lastInsertRowid);
  const csv = async (query = "") => {
    const res = await fetch(`${root}/api/admin/borrow-requests/export.csv?${query}`, { headers: { cookie } });
    assert.equal(res.status, 200);
    const [header, ...rows] = (await res.text()).replace(/^﻿/, "").trimEnd().split("\r\n").map((line) => line.split(","));
    return { header, rows };
  };
  return { db, adminId, loan, csv };
}

test("each returned loan shows its inspected condition as a label in the CSV; loans not yet back show nothing", async (t) => {
  const { db, adminId, loan, csv } = await start(t);
  const ids = {};
  for (const [i, condition] of RETURN_CONDITIONS.entries()) {
    ids[condition] = await loan(`2026-10-0${i + 1}`, "returned");
    await db.prepare(
      `INSERT INTO return_records (request_id, returned_at, condition, processed_by, equipment_status)
       VALUES (?, ?, ?, ?, 'AVAILABLE')`,
    ).run(ids[condition], "2026-10-09T09:30:00.000Z", condition, adminId);
  }
  const legacy = await loan("2026-09-01", "returned"); // returned before inspections existed: no return_records row
  const onLoan = await loan("2026-11-01", "approved");

  const { header, rows } = await csv("status=all"); // without a status the list shows pending requests only
  assert.equal(header.at(-1), "Condition");
  const byId = Object.fromEntries(rows.map((row) => [Number(row[0]), row]));
  assert.equal(rows.length, RETURN_CONDITIONS.length + 2);
  for (const condition of RETURN_CONDITIONS) {
    assert.equal(byId[ids[condition]].at(-1), CONDITION_LABELS[condition], condition);
    assert.equal(byId[ids[condition]].length, header.length);
  }
  assert.equal(byId[legacy].at(-1), "");
  assert.equal(byId[onLoan].at(-1), "");
  assert.equal(byId[onLoan].length, header.length, "an empty last cell still keeps the column count");
});

test("the status filter and the CSV agree: status=returned exports only returned loans, with their conditions", async (t) => {
  const { db, adminId, loan, csv } = await start(t);
  const back = await loan("2026-10-01", "returned");
  await db.prepare(
    `INSERT INTO return_records (request_id, returned_at, condition, processed_by, equipment_status)
     VALUES (?, '2026-10-08T09:30:00.000Z', 'MISSING_ACCESSORIES', ?, 'INSPECTION_REQUIRED')`,
  ).run(back, adminId);
  await loan("2026-10-20", "pending");
  await loan("2026-10-21", "rejected");

  const { rows } = await csv("status=returned");
  assert.deepEqual(rows.map((row) => [Number(row[0]), row.at(-2), row.at(-1)]), [[back, "returned", "Missing accessories"]]);
});
