import { Router } from "express";
import { requireAdmin } from "./auth.js";
import { isId, withTransaction } from "./db.js";
import { notify } from "./notifications.js";
import { addDaysISO, BORROW_MAX_DAYS, CONDITION_LABELS, EQUIPMENT_STATUS_BY_CONDITION, hasControlChars, parseISODate, rejectionReasonError, returnInspectionInput, todayISO } from "../shared/rules.js";

// Approving after the start date would create a loan that is already late, so the admin rejects instead.
const START_PASSED = "The start date has passed. Reject this request so the student can send a new one.";
// A student promoted to admin keeps their requests; someone else has to decide on them.
const OWN_REQUEST = "You cannot approve your own request. Another administrator must decide on it.";

const STATUSES = ["pending", "approved", "rejected", "returned", "cancelled"];
const SEARCH_MAX = 100;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const selectColumns = `
  SELECT r.id, r.equipment_id, e.name AS equipment_name, e.asset_id AS equipment_asset_id,
         e.location AS equipment_location, e.accessories, e.available AS stock, e.quantity AS total,
         r.user_id, u.full_name AS requester_name, u.email AS requester_email, u.role AS requester_role,
         r.borrow_date, r.return_date, r.purpose, r.status, r.created_at,
         r.decided_by, r.decided_at, r.decision_reason, r.returned_at,
         rr.id AS return_record_id, rr.returned_at AS inspected_returned_at, rr.condition AS return_condition,
         rr.accessories_returned, rr.accessories_missing, rr.notes AS return_notes,
         rr.processed_by, pu.full_name AS processor_name, rr.equipment_status AS return_equipment_status
  FROM borrow_requests r
  JOIN equipment e ON e.id = r.equipment_id
  JOIN users u ON u.id = r.user_id
  LEFT JOIN return_records rr ON rr.request_id = r.id
  LEFT JOIN users pu ON pu.id = rr.processed_by`;

const jsonArray = (value) => {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value ?? "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};

const asAdminRequest = (row) => ({
  id: row.id,
  equipmentId: row.equipment_id,
  equipmentName: row.equipment_name,
  equipmentAssetId: row.equipment_asset_id,
  equipmentLocation: row.equipment_location,
  stock: row.stock,
  total: row.total,
  userId: row.user_id,
  requesterName: row.requester_name,
  requesterEmail: row.requester_email,
  requesterRole: row.requester_role,
  borrowDate: row.borrow_date,
  returnDate: row.return_date,
  purpose: row.purpose,
  status: row.status,
  createdAt: row.created_at,
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
  decisionReason: row.decision_reason,
  returnedAt: row.returned_at,
  ...(jsonArray(row.accessories).length ? { accessories: jsonArray(row.accessories) } : {}),
  ...(row.return_record_id ? {
    returnRecord: {
      id: row.return_record_id,
      returnedAt: row.inspected_returned_at,
      condition: row.return_condition,
      accessoriesReturned: jsonArray(row.accessories_returned),
      accessoriesMissing: jsonArray(row.accessories_missing),
      notes: row.return_notes,
      processedBy: row.processed_by,
      processorName: row.processor_name,
      equipmentStatus: row.return_equipment_status,
    },
  } : {}),
});

class ConflictError extends Error {}
const conflict = (message) => Object.assign(new ConflictError(message), { status: 409 });
const forbidden = (message) => Object.assign(new ConflictError(message), { status: 403 });

// ILIKE treats % and _ as wildcards, so a search for "50%" escapes them with "!".
const contains = (text) => `%${text.replace(/[!%_]/g, (c) => `!${c}`)}%`;

// Turns the list's query string into a WHERE clause. Every value is bound, never pasted into the SQL.
// status: one status or "all" (default "pending"); from and to: borrow date range, inclusive;
// item: part of the item name or asset ID; borrower: part of the full name or email;
// due: "today" narrows the return date to the current Cambodia day.
export function historyFilter(query) {
  const value = (name) => query[name] ?? "";
  for (const name of ["status", "from", "to", "item", "borrower", "due"]) {
    if (typeof value(name) !== "string") return { error: `Use ${name} once.` };
  }
  const status = value("status") || "pending";
  if (status !== "all" && !STATUSES.includes(status)) {
    return { error: "Status must be pending, approved, rejected, returned, cancelled or all." };
  }
  const from = value("from");
  const to = value("to");
  if (from && !parseISODate(from)) return { error: "From must be a date like 2026-11-01." };
  if (to && !parseISODate(to)) return { error: "To must be a date like 2026-11-30." };
  if (from && to && from > to) return { error: "From must be on or before To." };
  const due = value("due");
  if (due && due !== "today") return { error: "Due must be today." };
  const item = value("item").trim();
  const borrower = value("borrower").trim();
  if (item.length > SEARCH_MAX || borrower.length > SEARCH_MAX) {
    return { error: `Searches must be ${SEARCH_MAX} characters or fewer.` };
  }
  // A NUL would make ILIKE match every row, so control characters are refused.
  if (CONTROL_CHARS.test(item) || CONTROL_CHARS.test(borrower)) return { error: "Searches cannot contain control characters." };

  const where = [];
  const params = [];
  const add = (sql, ...values) => {
    where.push(sql);
    params.push(...values);
  };
  if (status !== "all") add("r.status = ?", status);
  if (from) add("r.borrow_date >= ?", from);
  if (to) add("r.borrow_date <= ?", to);
  if (due) add("r.return_date = ?", todayISO());
  // Postgres LIKE is case-sensitive, so the searches use ILIKE to ignore case.
  if (item) add("(e.name ILIKE ? ESCAPE '!' OR e.asset_id ILIKE ? ESCAPE '!')", contains(item), contains(item));
  if (borrower) add("(u.full_name ILIKE ? ESCAPE '!' OR u.email ILIKE ? ESCAPE '!')", contains(borrower), contains(borrower));
  return { where: where.length ? where.join(" AND ") : "1 = 1", params };
}

// A cell that starts with = + - @ (also full-width, and after spaces or invisible characters) or with a tab or
// carriage return would run as a formula in a spreadsheet, so it gets a leading apostrophe.
// Cells with commas, quotes or line breaks are quoted (RFC 4180).
export function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\s\u200b]*[=+\-@＝＋－＠]|^[\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Reports are read in Cambodia, so timestamps and the file date use Phnom Penh time whatever the server's zone is.
const PHNOM_PENH = { timeZone: "Asia/Phnom_Penh" };
const phnomPenhDate = (date = new Date()) => date.toLocaleDateString("sv-SE", PHNOM_PENH);
const phnomPenhDateTime = (iso) => {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return iso ?? "";
  return date.toLocaleString("sv-SE", { ...PHNOM_PENH, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};

const CSV_COLUMNS = [
  ["Request ID", (r) => r.id],
  ["Item", (r) => r.equipmentName],
  ["Asset ID", (r) => r.equipmentAssetId],
  ["Borrower", (r) => r.requesterName],
  ["Email", (r) => r.requesterEmail],
  ["Borrow date", (r) => r.borrowDate],
  ["Due date", (r) => r.returnDate],
  ["Returned date", (r) => phnomPenhDateTime(r.returnedAt)],
  ["Status", (r) => r.status],
  // From the return inspection (SCRUM-26); empty for loans that are not back yet.
  ["Condition", (r) => {
    const code = r.returnRecord?.condition;
    if (!code) return "";
    return Object.hasOwn(CONDITION_LABELS, code) ? CONDITION_LABELS[code] : code; // own keys only, so "constructor" stays text
  }],
];

// The borrower's notice after a return inspection. The demo seed writes the same text.
export function returnNotice(itemName, condition) {
  if (condition === "GOOD") return `Equipment returned: ${itemName}.`;
  return condition === "MISSING_ACCESSORIES"
    ? "Your equipment return has been recorded. Further inspection is required."
    : "Your equipment return has been recorded. The equipment requires maintenance.";
}

export function adminBorrowRequestsRouter(db) {
  const router = Router();

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(requireAdmin(db));
  // A form or text post would otherwise skip the JSON parser and reach approve, reject, return or cancel with no body.
  // A POST with no Content-Type at all stays allowed: older clients record a return with an empty body (as GOOD).
  router.use((req, res, next) =>
    req.method === "POST" && req.headers["content-type"] !== undefined && !req.is("application/json")
      ? res.status(415).json({ error: "JSON only." })
      : next(),
  );

  const findRequest = (id) => db.prepare(`${selectColumns} WHERE r.id = ?`).get(id);
  // Inside a transaction: locks the request row, so two admins acting on it at once take turns.
  const lockRequest = (tx, id) =>
    tx.prepare("SELECT status, user_id, equipment_id, borrow_date FROM borrow_requests WHERE id = ? FOR UPDATE").get(id);
  const sendConflict = (res, err) => {
    if (err instanceof ConflictError) return res.status(err.status).json({ error: err.message });
    throw err;
  };

  // shortcut: no paging, every matching row is returned; add LIMIT and OFFSET if a term grows past a few thousand loans.
  const findHistory = async ({ where, params }) =>
    (await db.prepare(`${selectColumns} WHERE ${where} ORDER BY r.id DESC`).all(...params)).map(asAdminRequest);

  router.get("/", async (req, res) => {
    const filter = historyFilter(req.query);
    if (filter.error) return res.status(400).json({ error: filter.error });
    const rows = await findHistory(filter);
    const totals = Object.fromEntries(
      (await db.prepare("SELECT status, COUNT(*)::int AS n FROM borrow_requests GROUP BY status").all()).map((row) => [row.status, row.n]),
    );
    const counts = Object.fromEntries(STATUSES.map((name) => [name, totals[name] ?? 0]));
    // Only the due-today view needs this extra tab count; other responses keep their established shape.
    if (filter.due) {
      counts.dueToday = (
        await db.prepare("SELECT COUNT(*)::int AS n FROM borrow_requests WHERE status = 'approved' AND return_date = ?").get(todayISO())
      ).n;
    }
    return res.json({ requests: rows, counts, today: todayISO(), viewerId: req.user.id });
  });

  // The same filters as the list, so the file holds exactly the rows the admin is looking at.
  router.get("/export.csv", async (req, res) => {
    const filter = historyFilter(req.query);
    if (filter.error) return res.status(400).json({ error: filter.error });
    const lines = [CSV_COLUMNS.map(([title]) => title), ...(await findHistory(filter)).map((r) => CSV_COLUMNS.map(([, cell]) => cell(r)))];
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="borrowing-report-${phnomPenhDate()}.csv"`);
    // The byte order mark makes Excel read the file as UTF-8.
    return res.send(`\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`);
  });

  router.post("/:id/approve", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Request not found." });
    const request = await findRequest(id);
    if (!request) return res.status(404).json({ error: "Request not found." });
    if (request.user_id === req.user.id) return res.status(403).json({ error: OWN_REQUEST });
    if (request.status !== "pending") return res.status(409).json({ error: "Only pending requests can be approved." });
    if (request.borrow_date < todayISO()) return res.status(409).json({ error: START_PASSED });
    if (request.stock < 1) return res.status(409).json({ error: "This item is no longer available." });

    try {
      await withTransaction(db, async (tx) => {
        const current = await lockRequest(tx, id);
        if (!current || current.status !== "pending") throw conflict("Only pending requests can be approved.");
        if (current.user_id === req.user.id) throw forbidden(OWN_REQUEST);
        if (current.borrow_date < todayISO()) throw conflict(START_PASSED);
        const equipment = await tx
          .prepare("SELECT id, name, location, available, status FROM equipment WHERE id = ? FOR NO KEY UPDATE")
          .get(current.equipment_id);
        if (!equipment || equipment.available < 1 || equipment.status !== "AVAILABLE") throw conflict("This item is no longer available.");
        const decidedAt = new Date().toISOString();
        await tx.prepare("UPDATE equipment SET available = available - 1, updated_at = ? WHERE id = ?").run(
          decidedAt,
          equipment.id,
        );
        const returnDate = addDaysISO(current.borrow_date, BORROW_MAX_DAYS);
        await tx.prepare(
          "UPDATE borrow_requests SET status = 'approved', return_date = ?, decided_by = ?, decided_at = ? WHERE id = ?",
        ).run(
          returnDate,
          req.user.id,
          decidedAt,
          id,
        );
        await notify(tx, {
          userId: current.user_id,
          type: "request_approved",
          message: `Request approved. ${equipment.name} is ready for pickup at ${equipment.location} on ${current.borrow_date}; return by ${returnDate}.`,
        });
      });
    } catch (err) {
      return sendConflict(res, err);
    }
    return res.json({ request: asAdminRequest(await findRequest(id)) });
  });

  router.post("/:id/reject", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Request not found." });
    const reasonError = rejectionReasonError(req.body?.reason);
    if (reasonError) return res.status(400).json({ error: reasonError, fields: { reason: reasonError } });
    const reason = req.body.reason.trim();
    const request = await findRequest(id);
    if (!request) return res.status(404).json({ error: "Request not found." });
    if (request.status !== "pending") return res.status(409).json({ error: "Only pending requests can be rejected." });

    try {
      await withTransaction(db, async (tx) => {
        const current = await lockRequest(tx, id);
        if (!current || current.status !== "pending") throw conflict("Only pending requests can be rejected.");
        const equipment = await tx.prepare("SELECT name FROM equipment WHERE id = ? FOR NO KEY UPDATE").get(current.equipment_id);
        const decidedAt = new Date().toISOString();
        await tx.prepare(
          "UPDATE borrow_requests SET status = 'rejected', decided_by = ?, decided_at = ?, decision_reason = ? WHERE id = ?",
        ).run(req.user.id, decidedAt, reason, id);
        await notify(tx, {
          userId: current.user_id,
          type: "request_rejected",
          message: `Request rejected. ${equipment.name}. See the reason in My requests.`,
          reason,
        });
      });
    } catch (err) {
      return sendConflict(res, err);
    }
    return res.json({ request: asAdminRequest(await findRequest(id)) });
  });

  router.post("/:id/return", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Request not found." });
    const request = await findRequest(id);
    if (!request) return res.status(404).json({ error: "Request not found." });
    if (request.status !== "approved") {
      return res.status(409).json({ error: "Only approved loans can be marked returned." });
    }
    // Keep older admin clients working: an empty body records a GOOD inspection with every listed accessory returned.
    // The current admin UI always sends explicit inspection details.
    const hasInspection = req.body && Object.keys(req.body).length > 0;
    const inspectionInput = hasInspection
      ? req.body
      : { condition: "GOOD", accessoriesReturned: jsonArray(request.accessories), notes: "" };
    const inspection = returnInspectionInput(inspectionInput, jsonArray(request.accessories));
    if (Object.keys(inspection.fields).length) {
      return res.status(400).json({ error: "Please fix the inspection details.", fields: inspection.fields });
    }
    try {
      await withTransaction(db, async (tx) => {
        const current = await lockRequest(tx, id);
        if (!current || current.status !== "approved") throw conflict("Only approved loans can be marked returned.");
        const equipment = await tx.prepare("SELECT id, accessories FROM equipment WHERE id = ? FOR NO KEY UPDATE").get(current.equipment_id);
        const lockedInspectionInput = hasInspection
          ? req.body
          : { condition: "GOOD", accessoriesReturned: jsonArray(equipment?.accessories), notes: "" };
        const lockedInspection = returnInspectionInput(lockedInspectionInput, jsonArray(equipment?.accessories));
        if (Object.keys(lockedInspection.fields).length) {
          throw Object.assign(new Error("Please fix the inspection details."), { status: 400, fields: lockedInspection.fields });
        }
        const returnedAt = new Date().toISOString();
        await tx.prepare("UPDATE borrow_requests SET status = 'returned', returned_at = ? WHERE id = ?").run(returnedAt, id);
        const equipmentStatus = EQUIPMENT_STATUS_BY_CONDITION[lockedInspection.value.condition];
        await tx.prepare(`
          INSERT INTO return_records
            (request_id, returned_at, condition, accessories_returned, accessories_missing, notes, processed_by, equipment_status, created_at, updated_at)
          VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?)
        `).run(
          id, returnedAt, lockedInspection.value.condition,
          JSON.stringify(lockedInspection.value.accessoriesReturned), JSON.stringify(lockedInspection.value.accessoriesMissing),
          lockedInspection.value.notes, req.user.id, equipmentStatus, returnedAt, returnedAt,
        );
        if (equipmentStatus === "AVAILABLE") {
          await tx.prepare(`
            UPDATE equipment SET available = CASE WHEN status = 'AVAILABLE' THEN LEAST(available + 1, quantity) ELSE available END,
              updated_at = ? WHERE id = ?
          `).run(returnedAt, current.equipment_id);
        } else {
          // The aggregate equipment status is conservative: no copies are borrowable until an admin clears it after inspection or repair.
          await tx.prepare("UPDATE equipment SET status = ?, available = 0, updated_at = ? WHERE id = ?")
            .run(equipmentStatus, returnedAt, current.equipment_id);
        }
        await notify(tx, {
          userId: current.user_id,
          type: "request_returned",
          message: returnNotice(request.equipment_name, lockedInspection.value.condition),
          requestId: id,
        });
      });
    } catch (err) {
      if (err?.status === 400) return res.status(400).json({ error: err.message, fields: err.fields });
      return sendConflict(res, err);
    }
    return res.json({ request: asAdminRequest(await findRequest(id)) });
  });

  router.post("/:id/cancel", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Request not found." });
    const request = await findRequest(id);
    if (!request) return res.status(404).json({ error: "Request not found." });
    // A rejection is already a final decision with a reason the student must keep seeing.
    if (request.status !== "approved") {
      return res.status(409).json({ error: "Only approved requests can be cancelled by admin." });
    }
    const reasonRaw = req.body?.reason;
    const reason = typeof reasonRaw === "string" ? reasonRaw.trim() : "";
    if (reasonRaw !== undefined && reasonRaw !== null && reason.length > 300) {
      return res.status(400).json({
        error: "Reason must be 300 characters or fewer.",
        fields: { reason: "Reason must be 300 characters or fewer." },
      });
    }
    if (hasControlChars(reason)) {
      return res.status(400).json({
        error: "Reason cannot contain control characters.",
        fields: { reason: "Reason cannot contain control characters." },
      });
    }
    try {
      await withTransaction(db, async (tx) => {
        const current = await lockRequest(tx, id);
        if (!current || current.status !== "approved") {
          throw conflict("Only approved requests can be cancelled by admin.");
        }
        await tx.prepare("SELECT id FROM equipment WHERE id = ? FOR NO KEY UPDATE").get(current.equipment_id);
        const decidedAt = new Date().toISOString();
        if (current.status === "approved") {
          await tx.prepare("UPDATE equipment SET available = LEAST(available + 1, quantity), updated_at = ? WHERE id = ?").run(
            decidedAt,
            current.equipment_id,
          );
        }
        await tx.prepare(
          "UPDATE borrow_requests SET status = 'cancelled', decided_by = ?, decided_at = ?, decision_reason = ? WHERE id = ?",
        ).run(req.user.id, decidedAt, reason || null, id);
        const reasonText = reason ? ` Reason: ${reason}` : "";
        await notify(tx, {
          userId: current.user_id,
          type: "request_cancelled",
          message: `Your request for ${request.equipment_name} was cancelled by an administrator.${reasonText}`.slice(0, 300),
          requestId: id,
        });
      });
    } catch (err) {
      return sendConflict(res, err);
    }
    return res.json({ request: asAdminRequest(await findRequest(id)) });
  });

  return router;
}
