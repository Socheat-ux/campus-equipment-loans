import { Router } from "express";
import { requireAdmin } from "./auth.js";
import { todayISO } from "../shared/rules.js";

const TIME_ZONE = "Asia/Phnom_Penh";
const pad = (value) => String(value).padStart(2, "0");

// The report month follows the reader's calendar, not the server's UTC month.
export function phnomPenhMonth(date = new Date()) {
  const [yearText, monthText] = date.toLocaleDateString("sv-SE", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
  }).split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  return {
    key: `${year}-${pad(month)}`,
    start: `${year}-${pad(month)}-01`,
    end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

export function overviewRouter(db) {
  const router = Router();

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(requireAdmin(db));

  router.get("/", async (req, res) => {
    const today = todayISO();
    const month = phnomPenhMonth();
    const row = await db
      .prepare(
        `SELECT
           (SELECT COUNT(*)::int FROM borrow_requests WHERE status = 'pending') AS pending,
           (SELECT COUNT(*)::int FROM borrow_requests WHERE status = 'approved') AS on_loan,
           (SELECT COUNT(*)::int FROM borrow_requests WHERE status = 'approved' AND return_date < ?) AS overdue,
           (SELECT COUNT(*)::int FROM borrow_requests WHERE status = 'approved' AND return_date = ?) AS due_today`,
      )
      .get(today, today);
    const counts = { pending: row.pending, onLoan: row.on_loan, overdue: row.overdue, dueToday: row.due_today };
    // A loan is a request that was actually approved, whether it is still out or already returned.
    const rows = await db
      .prepare(
        `SELECT e.id AS equipment_id, e.name AS equipment_name, COUNT(*)::int AS loans
         FROM borrow_requests r
         JOIN equipment e ON e.id = r.equipment_id
         WHERE r.status IN ('approved', 'returned') AND r.borrow_date >= ? AND r.borrow_date <= ?
         GROUP BY e.id, e.name
         ORDER BY loans DESC, e.id ASC
         LIMIT 5`,
      )
      .all(month.start, month.end);
    const topItems = rows.map((item) => ({
      equipmentId: item.equipment_id,
      equipmentName: item.equipment_name,
      loans: item.loans,
    }));
    return res.json({ today, month, counts, topItems });
  });

  return router;
}
