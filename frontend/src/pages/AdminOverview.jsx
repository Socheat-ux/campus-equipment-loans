import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import { ErrorText } from "../auth/AuthUI.jsx";
import { formatDate } from "../equipment/cards.js";
import { AlertIcon, CheckCircleIcon, HistoryIcon, RequestsIcon } from "../components/Icons.jsx";
import { getAdminOverview } from "../borrowRequests/overviewApi.js";

const EMPTY_COUNTS = { pending: 0, onLoan: 0, overdue: 0, dueToday: 0 };

const STATS = [
  {
    key: "pending",
    label: "Pending requests",
    note: "Waiting for a decision",
    to: "/admin/requests?status=pending",
    Icon: RequestsIcon,
  },
  {
    key: "onLoan",
    label: "Items on loan",
    note: "Approved and not returned",
    to: "/admin/requests?status=approved",
    Icon: CheckCircleIcon,
  },
  {
    key: "overdue",
    label: "Overdue loans",
    note: "Past their return date",
    to: "/admin/overdue",
    Icon: AlertIcon,
  },
  {
    key: "dueToday",
    label: "Due today",
    note: "Return date is today",
    to: "/admin/requests?status=approved&due=today",
    Icon: HistoryIcon,
  },
];

export default function AdminOverview() {
  const [data, setData] = useState({ counts: EMPTY_COUNTS, topItems: [], today: "", month: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getAdminOverview());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const month = data.month?.start
    ? `${formatDate(data.month.start)} – ${formatDate(data.month.end)}`
    : "—";

  return (
    <DashboardLayout active="overview">
      <div className="dash-page">
        <nav className="dash-breadcrumb" aria-label="Breadcrumb">
          <span>Home</span><span aria-hidden="true">/</span><span aria-current="page">Overview</span>
        </nav>
        <div className="dash-page-head">
          <div>
            <h1>Overview</h1>
            <p>Today's numbers at a glance. As of {formatDate(data.today)}.</p>
          </div>
          <button type="button" className="dash-clear-btn" onClick={load} disabled={loading}>Refresh</button>
        </div>

        <section className="dash-stats dash-overview-stats" aria-label="Today's counts">
          {STATS.map(({ key, label, note, to, Icon }) => (
            <Link key={key} className="dash-stat-link" to={to}>
              <article className="dash-stat">
                <span className="dash-stat-icon"><Icon size={22} /></span>
                <span className="dash-stat-text">
                  <span className="dash-stat-label">{label}</span>
                  <strong className="dash-stat-value">{data.counts[key] ?? 0}</strong>
                  <span className="dash-stat-note">{note}</span>
                </span>
              </article>
            </Link>
          ))}
        </section>

        <section className="dash-panel" aria-labelledby="top-items-title">
          <div className="dash-panel-head">
            <div>
              <h2 id="top-items-title">Top 5 borrowed items this month</h2>
              <p>Phnom Penh month: {month}</p>
            </div>
          </div>
          {loading && <p className="dash-empty">Loading overview…</p>}
          {!loading && error && (
            <div className="dash-empty"><ErrorText>{error}</ErrorText><button type="button" className="dash-clear-btn" onClick={load}>Try again</button></div>
          )}
          {!loading && !error && data.topItems.length === 0 && <p className="dash-empty">No loans were recorded this month.</p>}
          {!loading && !error && data.topItems.length > 0 && (
            <ol className="dash-top-list">
              {data.topItems.map((item, index) => (
                <li key={item.equipmentId}>
                  <span className="dash-top-rank" aria-hidden="true">{index + 1}</span>
                  <span className="dash-top-name">{item.equipmentName}</span>
                  <strong className="dash-top-loans">{item.loans} {item.loans === 1 ? "loan" : "loans"}</strong>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
