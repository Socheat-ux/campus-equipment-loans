import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../../db.js";
import { runReminderJob } from "../../jobs/reminderJob.js";

test("scheduled reminders use the local date, send each stage once, and skip inactive loans", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  const user = await db.prepare("INSERT INTO users (email, full_name, role, password_hash) VALUES ('reminder.test@student.cadt.edu.kh', 'Reminder Test', 'student', 'x') RETURNING id").run();
  const equipment = await db.prepare("INSERT INTO equipment (name, category, quantity) VALUES ('Test camera', 'Camera', 5) RETURNING id").run();
  const insertLoan = db.prepare(`
    INSERT INTO borrow_requests (equipment_id, user_id, borrow_date, return_date, status)
    VALUES (?, ?, '2026-11-20', ?, ?)
    RETURNING id
  `);
  const loans = [
    ["2026-11-29", "approved"], // overdue on the Phnom Penh date, though UTC is still November 29
    ["2026-11-30", "approved"],
    ["2026-12-01", "approved"],
    ["2026-12-03", "approved"],
    ["2026-12-01", "returned"],
  ];
  for (const [dueDate, status] of loans) await insertLoan.run(equipment.lastInsertRowid, user.lastInsertRowid, dueDate, status);

  const sent = [];
  const mailer = { enabled: true, async sendReminder(message) { sent.push(message); } };
  const now = new Date("2026-11-30T01:00:00.000Z"); // 08:00 on November 30 in Phnom Penh
  const options = { mailer, now, timeZone: "Asia/Phnom_Penh", logger: { error() {} } };

  assert.deepEqual(await runReminderJob(db, options), { sent: 4, failed: 0, disabled: false });
  assert.deepEqual(sent.map(({ reminderType }) => reminderType).sort(), ["due_today", "one_day", "overdue", "three_day"]);
  assert.ok(sent.every(({ to, name, equipmentName }) => to === "reminder.test@student.cadt.edu.kh" && name === "Reminder Test" && equipmentName === "Test camera"));
  assert.deepEqual(await runReminderJob(db, options), { sent: 0, failed: 0, disabled: false });
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM email_logs").get()).n, 4);
});

test("reminder job does not run when SMTP is disabled", async () => {
  assert.deepEqual(await runReminderJob({}, { mailer: { enabled: false } }), { sent: 0, failed: 0, disabled: true });
});
