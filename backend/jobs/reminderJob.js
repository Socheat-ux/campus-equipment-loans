import cron from "node-cron";
import { addDaysISO } from "../../shared/rules.js";

const TYPES = ["three_day", "one_day", "due_today", "overdue"];
const RETRY_AFTER_MINUTES = 10;
const STALE_AFTER_MINUTES = 30;
const DAILY_SCHEDULE = "0 8 * * *";

function localDate(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}

function targetsFor(today) {
  return [
    ["three_day", addDaysISO(today, 3)],
    ["one_day", addDaysISO(today, 1)],
    ["due_today", today],
    ["overdue", null],
  ];
}

const approvedLoans = (db, reminderType, dueDate, today, now) => {
  const dateFilter = reminderType === "overdue" ? "r.return_date < ?" : "r.return_date = ?";
  const sendingCutoff = new Date(now.getTime() - STALE_AFTER_MINUTES * 60_000).toISOString();
  return db.prepare(`
    SELECT r.id AS request_id, r.user_id, r.return_date, u.email, u.full_name, e.name AS equipment_name
    FROM borrow_requests r
    JOIN users u ON u.id = r.user_id
    JOIN equipment e ON e.id = r.equipment_id
    WHERE r.status = 'approved' AND ${dateFilter}
      AND NOT EXISTS (
        SELECT 1 FROM email_logs l
        WHERE l.request_id = r.id AND l.reminder_type = ?
          AND (l.status = 'sent' OR (l.status = 'sending' AND l.updated_at > ?))
      )
    ORDER BY r.return_date, r.id
    LIMIT 250
  `).all(reminderType === "overdue" ? today : dueDate, reminderType, sendingCutoff);
};

async function claim(db, row, reminderType, now) {
  const retryCutoff = new Date(now.getTime() - RETRY_AFTER_MINUTES * 60_000).toISOString();
  const staleCutoff = new Date(now.getTime() - STALE_AFTER_MINUTES * 60_000).toISOString();
  const result = await db.prepare(`
    INSERT INTO email_logs (request_id, user_id, reminder_type, recipient_email, status)
    VALUES (?, ?, ?, ?, 'sending')
    ON CONFLICT (request_id, reminder_type) DO UPDATE SET
      recipient_email = EXCLUDED.recipient_email,
      status = 'sending',
      error_message = NULL,
      updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    WHERE (email_logs.status = 'failed' AND email_logs.updated_at < ?)
       OR (email_logs.status = 'sending' AND email_logs.updated_at < ?)
    RETURNING id
  `).run(row.request_id, row.user_id, reminderType, row.email, retryCutoff, staleCutoff);
  return result.lastInsertRowid;
}

async function updateLog(db, id, status, error = null) {
  await db.prepare(`
    UPDATE email_logs
    SET status = ?, sent_at = CASE WHEN ? = 'sent' THEN to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE sent_at END,
        error_message = ?, updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    WHERE id = ?
  `).run(status, status, error, id);
}

export async function runReminderJob(db, { mailer, now = new Date(), timeZone = process.env.APP_TIMEZONE || "Asia/Phnom_Penh", logger = console } = {}) {
  if (!mailer?.enabled || typeof mailer.sendReminder !== "function") return { sent: 0, failed: 0, disabled: true };

  const today = localDate(now, timeZone);
  let sent = 0;
  let failed = 0;
  for (const [reminderType, dueDate] of targetsFor(today)) {
    if (!TYPES.includes(reminderType)) continue;
    const rows = await approvedLoans(db, reminderType, dueDate, today, now);
    for (const row of rows) {
      const logId = await claim(db, row, reminderType, now);
      if (logId === undefined) continue;
      try {
        const stillApproved = await db.prepare("SELECT 1 AS yes FROM borrow_requests WHERE id = ? AND status = 'approved'").get(row.request_id);
        if (!stillApproved) {
          await updateLog(db, logId, "failed", "Loan is no longer active; reminder skipped.");
          continue;
        }
        await mailer.sendReminder({
          to: row.email,
          name: row.full_name,
          equipmentName: row.equipment_name,
          dueDate: row.return_date,
          reminderType,
        });
        await updateLog(db, logId, "sent");
        sent++;
      } catch (error) {
        const message = String(error?.message || error).slice(0, 500);
        await updateLog(db, logId, "failed", message);
        logger.error?.(`Email reminder failed for request ${row.request_id}: ${message}`);
        failed++;
      }
    }
  }
  return { sent, failed, disabled: false };
}

export function startReminderJob(db, { mailer, logger = console, timeZone = process.env.APP_TIMEZONE || "Asia/Phnom_Penh" } = {}) {
  if (!mailer?.enabled) {
    logger.warn?.("Scheduled email reminders are disabled; configure SMTP_HOST and SMTP_FROM (plus SMTP_USER and SMTP_PASS when authentication is required).");
    return null;
  }
  if (!cron.validate(DAILY_SCHEDULE)) throw new Error("Invalid email reminder schedule.");

  const task = cron.schedule(DAILY_SCHEDULE, () => {
    runReminderJob(db, { mailer, timeZone, logger }).catch((error) => logger.error?.("Email reminder job failed:", error));
  }, { timezone: timeZone });
  runReminderJob(db, { mailer, timeZone, logger }).catch((error) => logger.error?.("Initial email reminder run failed:", error));
  return task;
}
