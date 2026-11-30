import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import { ErrorText } from "../auth/AuthUI.jsx";
import { formatDate } from "../equipment/cards.js";
import { CONDITION_LABELS, EQUIPMENT_STATUS_LABELS } from "../../../shared/rules.js";
import { listAdminBorrowRequests } from "../borrowRequests/adminApi.js";

const EMPTY_DATA = { requests: [], counts: { returned: 0 } };

function formatReturnTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "Asia/Phnom_Penh",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function AdminReturns() {
  const [data, setData] = useState(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await listAdminBorrowRequests("returned"));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const returns = data.requests ?? [];

  return (
    <DashboardLayout active="returns">
      <div className="dash-page">
        <nav className="dash-breadcrumb" aria-label="Breadcrumb">
          <span>Home</span><span aria-hidden="true">/</span><span aria-current="page">Returns</span>
        </nav>
        <div className="dash-page-head">
          <div>
            <h1>Return inspections</h1>
            <p>Review returned equipment, its condition, and any missing accessories.</p>
          </div>
          <button type="button" className="dash-clear-btn" onClick={load} disabled={loading}>Refresh</button>
        </div>

        <section className="dash-panel" aria-labelledby="returns-title">
          <div className="dash-panel-head">
            <div><h2 id="returns-title">Returned equipment</h2><p>{data.counts?.returned ?? returns.length} recorded returns</p></div>
          </div>
          {loading && <p className="dash-empty">Loading return inspections…</p>}
          {!loading && error && (
            <div className="dash-empty">
              <ErrorText>{error}</ErrorText>
              <button type="button" className="dash-clear-btn" onClick={load}>Try again</button>
            </div>
          )}
          {!loading && !error && returns.length === 0 && <p className="dash-empty">No returns have been recorded.</p>}
          {!loading && !error && returns.length > 0 && (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th scope="col">Returned</th>
                    <th scope="col">Equipment</th>
                    <th scope="col">Borrower</th>
                    <th scope="col">Condition</th>
                    <th scope="col">Accessories</th>
                    <th scope="col">Equipment status</th>
                    <th scope="col">Inspection notes</th>
                  </tr>
                </thead>
                <tbody>
                  {returns.map((request) => {
                    const inspection = request.returnRecord;
                    const returnedAccessories = inspection?.accessoriesReturned ?? [];
                    const missingAccessories = inspection?.accessoriesMissing ?? [];
                    return (
                      <tr key={request.id}>
                        <td>{formatReturnTimestamp(inspection?.returnedAt ?? request.returnedAt)}</td>
                        <td><strong>{request.equipmentName}</strong><small>{request.equipmentAssetId}</small></td>
                        <td><strong>{request.requesterName}</strong><small>{request.requesterEmail}</small></td>
                        <td>{inspection ? CONDITION_LABELS[inspection.condition] ?? inspection.condition : "Inspection unavailable"}</td>
                        <td>
                          {inspection
                            ? `${returnedAccessories.length} returned${missingAccessories.length ? ` · Missing: ${missingAccessories.join(", ")}` : ""}`
                            : "—"}
                        </td>
                        <td>{inspection ? EQUIPMENT_STATUS_LABELS[inspection.equipmentStatus] ?? inspection.equipmentStatus : "—"}</td>
                        <td>{inspection?.notes || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
