import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import Toast from "../components/equipment/Toast.jsx";
import { ErrorText } from "../auth/AuthUI.jsx";
import { formatDate } from "../equipment/cards.js";
import { CONDITION_LABELS, EQUIPMENT_STATUS_LABELS, RETURN_CONDITIONS, REJECTION_REASON_MAX, todayISO } from "../../../shared/rules.js";
import {
  approveBorrowRequest,
  cancelBorrowRequestAdmin,
  listAdminBorrowRequests,
  rejectBorrowRequest,
  returnBorrowRequest,
} from "../borrowRequests/adminApi.js";

const FILTERS = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "dueToday", label: "Due today" },
  { key: "returned", label: "Returned" },
  { key: "rejected", label: "Rejected" },
  { key: "cancelled", label: "Cancelled" },
];

const EMPTY_COUNTS = { pending: 0, approved: 0, returned: 0, rejected: 0, cancelled: 0 };

// Links from the overview arrive as a query string, so the list can open with the matching filter already applied.
const readFilter = () => {
  const params = new URLSearchParams(globalThis.location?.search ?? "");
  const requested = params.get("status");
  const status = FILTERS.some(({ key }) => key === requested) ? requested : "pending";
  return { status, due: params.get("due") === "today" ? "today" : "" };
};

const writeFilter = ({ status, due }) => {
  if (!globalThis.history?.replaceState) return;
  const url = new URL(globalThis.location?.href ?? "http://localhost/admin/requests");
  url.searchParams.set("status", status);
  if (due) url.searchParams.set("due", due);
  else url.searchParams.delete("due");
  globalThis.history.replaceState(null, "", `${url.pathname}${url.search}`);
};

const requestFilter = ({ status, due }) => ({ status: due === "today" ? "approved" : status, due });

export default function AdminBorrowRequests() {
  const [filter, setFilter] = useState(readFilter);
  const [data, setData] = useState({ requests: [], counts: EMPTY_COUNTS });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [review, setReview] = useState(null);
  const [stage, setStage] = useState("review");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [adminCancel, setAdminCancel] = useState(null); // { id, requesterName, equipmentName }
  const [adminCancelReason, setAdminCancelReason] = useState("");
  const [adminCancelError, setAdminCancelError] = useState("");
  const [returning, setReturning] = useState(null);
  const [returnCondition, setReturnCondition] = useState("GOOD");
  const [returnedAccessories, setReturnedAccessories] = useState([]);
  const [returnNotes, setReturnNotes] = useState("");
  const [returnError, setReturnError] = useState("");
  const { status, due } = filter;
  // A pending request whose start date is before today (Cambodia day from the server) can only be rejected.
  const startPassed = (request) => request.status === "pending" && request.borrowDate < (data.today ?? todayISO());
  // An admin who was promoted from student may see their own requests; another admin has to approve those.
  const ownRequest = (request) => data.viewerId !== undefined && request.userId === data.viewerId;
  const canApprove = (request) => !startPassed(request) && !ownRequest(request);

  const load = useCallback(async (nextFilter) => {
    setLoading(true);
    setError("");
    try {
      const requested = requestFilter(nextFilter);
      setData(await listAdminBorrowRequests(requested.status, requested.due));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(filter);
  }, [load, filter]);

  const closeReview = () => {
    if (busy) return;
    setReview(null);
    setStage("review");
    setReason("");
  };

  const openReview = (request) => {
    setReview(request);
    setStage("review");
    setReason("");
  };

  const decide = async (decision) => {
    if (!review || busy) return;
    const trimmed = reason.trim();
    if (decision === "reject" && !trimmed) {
      setToast({ type: "error", message: "A reason is required." });
      return;
    }
    setBusy(true);
    try {
      if (decision === "approve") await approveBorrowRequest(review.id);
      else await rejectBorrowRequest(review.id, trimmed);
      setToast({ type: "success", message: decision === "approve" ? "Request approved." : "Request rejected." });
      setReview(null);
      setStage("review");
      setReason("");
      await load(filter);
    } catch (err) {
      setToast({ type: "error", message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const openReturn = (request) => {
    setReturning(request);
    setReturnCondition("GOOD");
    setReturnedAccessories(request.accessories ?? []);
    setReturnNotes("");
    setReturnError("");
  };

  const closeReturn = () => {
    if (busy) return;
    setReturning(null);
    setReturnError("");
  };

  const markReturned = async () => {
    if (!returning || busy) return;
    const missing = (returning.accessories ?? []).filter((item) => !returnedAccessories.includes(item));
    if (returnCondition === "MISSING_ACCESSORIES" && missing.length === 0) {
      setReturnError("Mark at least one accessory as missing for this condition.");
      return;
    }
    setBusy(true);
    try {
      await returnBorrowRequest(returning.id, {
        condition: returnCondition,
        accessoriesReturned: returnedAccessories,
        notes: returnNotes,
      });
      setReturning(null);
      const equipmentStatus = returnCondition === "GOOD" ? "AVAILABLE" : returnCondition === "MISSING_ACCESSORIES" ? "INSPECTION_REQUIRED" : "MAINTENANCE";
      setToast({ type: "success", message: `Return recorded. Equipment status: ${EQUIPMENT_STATUS_LABELS[equipmentStatus]}.` });
      await load(filter);
    } catch (err) {
      setReturnError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pending = data.counts.pending ?? 0;
  const countFor = (key) => data.counts[key] ?? 0;
  const chooseFilter = (key) => {
    const next = { status: key, due: key === "dueToday" ? "today" : "" };
    setFilter(next);
    writeFilter(next);
    closeReview();
  };

  return (
    <DashboardLayout active="requests">
      <div className="dash-page">
        <nav className="dash-breadcrumb" aria-label="Breadcrumb">
          <span>Home</span>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Borrow requests</span>
        </nav>

        <div className="dash-page-head">
          <div>
            <h1>Borrow requests</h1>
            <p>{pending} requests are waiting for your review.</p>
          </div>
        </div>

        <section className="dash-panel dash-requests-panel" aria-labelledby="borrow-requests-title">
          <div className="dash-panel-head">
            <div>
              <h2 id="borrow-requests-title">Requests</h2>
              <p>
                {status === "dueToday"
                  ? "Approved loans whose return date is today."
                  : status === "returned"
                    ? "Completed equipment returns and their inspection results."
                  : status === "cancelled"
                    ? "Cancelled requests with reason (when provided)."
                    : "Approve or reject equipment loans submitted by students and faculty."}
              </p>
            </div>
            <div className="dash-request-filters" role="group" aria-label="Filter requests by status">
              {FILTERS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  className={`dash-filter-pill${status === key ? " is-active" : ""}`}
                  aria-pressed={status === key}
                  onClick={() => chooseFilter(key)}
                >
                  {label}
                  <span>{countFor(key)}</span>
                </button>
              ))}
            </div>
          </div>

          {loading && <p className="dash-empty">Loading requests…</p>}

          {!loading && error && (
            <div className="dash-empty">
              <ErrorText>{error}</ErrorText>
              <button type="button" className="dash-clear-btn" onClick={() => load(filter)}>
                Try again
              </button>
            </div>
          )}

          {!loading && !error && data.requests.length === 0 && (
            <p className="dash-empty">{status === "dueToday" ? "No approved loans are due today." : `No ${status} requests.`}</p>
          )}

          {!loading && !error && data.requests.length > 0 && (
            <div className="dash-table-wrap">
              <table className="dash-table dash-requests-table">
                <thead>
                  <tr>
                    <th scope="col">Requester</th>
                    <th scope="col">Item</th>
                    <th scope="col">Borrow date</th>
                    {status === "cancelled" ? (
                      <th scope="col">Reason for cancelling</th>
                    ) : (
                      <>
                        <th scope="col">Return by</th>
                        <th scope="col">Stock</th>
                      </>
                    )}
                    {status !== "cancelled" && <th scope="col" className="dash-actions-col">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.requests.map((request) => (
                    <tr key={request.id}>
                      <td>
                        <strong>{request.requesterName}</strong>
                        <small>{request.requesterRole}</small>
                      </td>
                      <td>
                        <strong>{request.equipmentName}</strong>
                        <small>{request.equipmentAssetId}</small>
                        {request.returnRecord && <small>{CONDITION_LABELS[request.returnRecord.condition]} · {EQUIPMENT_STATUS_LABELS[request.returnRecord.equipmentStatus]}</small>}
                        {request.returnRecord?.accessoriesMissing?.length > 0 && <small>Missing: {request.returnRecord.accessoriesMissing.join(", ")}</small>}
                      </td>
                      <td>{formatDate(request.borrowDate)}</td>
                      {status === "cancelled" ? (
                        <td>{request.decisionReason || "—"}</td>
                      ) : (
                        <>
                          <td>{formatDate(request.returnDate)}</td>
                          <td>{request.stock} of {request.total} available</td>
                        </>
                      )}
                      {status !== "cancelled" && (
                        <td className="dash-actions-col">
                          {request.status === "pending" ? (
                            <div className="dash-request-actions">
                              {startPassed(request) && <span className="dash-status is-out">Start date passed</span>}
                              {ownRequest(request) && <span className="dash-status is-out">Your own request</span>}
                              <button type="button" className="dash-reject-btn" disabled={busy} onClick={() => openReview(request)}>
                                Reject
                              </button>
                              {canApprove(request) && (
                                <button type="button" className="btn-primary dash-save-btn" disabled={busy} onClick={() => openReview(request)}>
                                  Approve
                                </button>
                              )}
                            </div>
                          ) : request.status === "approved" ? (
                            <div className="dash-request-actions">
<<<<<<< HEAD
                              <button type="button" className="btn-primary dash-save-btn" disabled={busy} onClick={() => markReturned(request)}>
                                Record return
                              </button>
=======
                              {request.status === "approved" && (
                                <button type="button" className="btn-primary dash-save-btn" disabled={busy} onClick={() => openReturn(request)}>
                                  Process Return
                                </button>
                              )}
>>>>>>> 02d8cb9b5cfdc26112e3e9290d4fab5e775020d7
                              <button
                                type="button"
                                className="dash-reject-btn"
                                disabled={busy}
                                onClick={() => {
                                  if (busy) return;
                                  setAdminCancel({ id: request.id, requesterName: request.requesterName, equipmentName: request.equipmentName });
                                  setAdminCancelReason("");
                                  setAdminCancelError("");
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : request.status === "rejected" && request.decisionReason ? (
                            <span className="dash-status is-out">Reason: {request.decisionReason}</span>
                          ) : null}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {review && (
        <div
          className="dash-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeReview();
          }}
        >
          <section className="dash-review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title">
            <div className="dash-drawer-head">
              <div>
                <h2 id="review-title">Review request</h2>
                <p>{review.requesterName} · {review.equipmentName}</p>
              </div>
              <button type="button" className="dash-drawer-close" aria-label="Close review dialog" onClick={closeReview} disabled={busy}>
                ×
              </button>
            </div>

            <div className="dash-drawer-body">
              {stage === "review" ? (
                <>
                  <dl className="dash-review-details">
                    <div><dt>Requester</dt><dd>{review.requesterName}</dd></div>
                    <div><dt>Item</dt><dd>{review.equipmentName} ({review.equipmentAssetId})</dd></div>
                    <div><dt>Borrow date</dt><dd>{formatDate(review.borrowDate)}</dd></div>
                    <div><dt>Return by</dt><dd>{formatDate(review.returnDate)}</dd></div>
                    <div><dt>Purpose</dt><dd>{review.purpose || "—"}</dd></div>
                  </dl>
                  <p className="dash-review-note">
                    {ownRequest(review)
                      ? "This is your own request. Another administrator must approve it."
                      : startPassed(review)
                      ? "Start date passed. Reject this request so the student can send a new one."
                      : `${review.stock} of ${review.total} available. Approving reserves this item for the borrow dates.`}
                  </p>
                </>
              ) : (
                <>
                  <p className="dash-review-note">Rejecting {review.equipmentName} for {review.requesterName}.</p>
                  <div className="field dash-reason-field">
                    <label htmlFor="reject-reason">Reason for rejection (shown to the student)</label>
                    <textarea
                      id="reject-reason"
                      value={reason}
                      maxLength={REJECTION_REASON_MAX}
                      rows={5}
                      required
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="dash-drawer-foot">
              {stage === "review" ? (
                <>
                  <button type="button" className="btn-outline" onClick={closeReview} disabled={busy}>Cancel</button>
                  <button type="button" className="dash-reject-btn" onClick={() => setStage("reject")} disabled={busy}>Reject</button>
                  {canApprove(review) && (
                    <button type="button" className="btn-primary dash-save-btn" onClick={() => decide("approve")} disabled={busy}>
                      Approve request
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button type="button" className="btn-outline" onClick={() => setStage("review")} disabled={busy}>Back</button>
                  <button
                    type="button"
                    className="dash-danger-btn"
                    onClick={() => decide("reject")}
                    disabled={busy || !reason.trim()}
                  >
                    Confirm rejection
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {returning && (
        <div className="dash-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeReturn()}>
          <section className="dash-review-dialog dash-return-dialog" role="dialog" aria-modal="true" aria-labelledby="return-title">
            <div className="dash-drawer-head">
              <div>
                <h2 id="return-title">Inspect and process return</h2>
                <p>{returning.requesterName} · {returning.equipmentName}</p>
              </div>
              <button type="button" className="dash-drawer-close" aria-label="Close return inspection" disabled={busy} onClick={closeReturn}>×</button>
            </div>
            <div className="dash-drawer-body">
              <dl className="dash-review-details">
                <div><dt>Borrower</dt><dd>{returning.requesterName}</dd></div>
                <div><dt>Equipment</dt><dd>{returning.equipmentName} ({returning.equipmentAssetId})</dd></div>
                <div><dt>Borrowed</dt><dd>{formatDate(returning.borrowDate)}</dd></div>
                <div><dt>Expected return</dt><dd>{formatDate(returning.returnDate)}</dd></div>
              </dl>
              <div className="field dash-reason-field">
                <label htmlFor="return-condition">Equipment condition</label>
                <select id="return-condition" className="return-select" value={returnCondition} onChange={(event) => setReturnCondition(event.target.value)}>
                  {RETURN_CONDITIONS.map((value) => <option key={value} value={value}>{CONDITION_LABELS[value]}</option>)}
                </select>
              </div>
              <fieldset className="return-accessories">
                <legend>Accessories returned</legend>
                {returning.accessories?.length ? returning.accessories.map((accessory) => (
                  <label key={accessory}>
                    <input
                      type="checkbox"
                      checked={returnedAccessories.includes(accessory)}
                      onChange={(event) => setReturnedAccessories((current) => event.target.checked
                        ? [...current, accessory]
                        : current.filter((value) => value !== accessory))}
                    />
                    {accessory}
                  </label>
                )) : <p className="dash-review-note">No accessories are recorded for this equipment.</p>}
              </fieldset>
              <div className="field dash-reason-field">
                <label htmlFor="return-notes">Inspection notes</label>
                <textarea id="return-notes" value={returnNotes} maxLength={1000} rows={4} onChange={(event) => setReturnNotes(event.target.value)} placeholder="Enter damage, missing items, or inspection notes" />
                <small className="hint">Up to 1,000 characters.</small>
              </div>
              <p className="dash-review-note">
                Confirmation: {CONDITION_LABELS[returnCondition]}; {returning.accessories?.length
                  ? `${returnedAccessories.length} of ${returning.accessories.length} accessories returned.`
                  : "no accessories are listed."} Equipment will be {EQUIPMENT_STATUS_LABELS[
                    returnCondition === "GOOD" ? "AVAILABLE" : returnCondition === "MISSING_ACCESSORIES" ? "INSPECTION_REQUIRED" : "MAINTENANCE"
                  ].toLowerCase()}.
              </p>
              {returnError && <ErrorText>{returnError}</ErrorText>}
            </div>
            <div className="dash-drawer-foot">
              <button type="button" className="btn-outline" disabled={busy} onClick={closeReturn}>Cancel</button>
              <button type="button" className="btn-primary dash-save-btn" disabled={busy} onClick={markReturned}>
                {busy ? "Saving return..." : "Confirm Return"}
              </button>
            </div>
          </section>
        </div>
      )}

      {adminCancel && (
        <div
          className="dash-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setAdminCancel(null);
              setAdminCancelReason("");
              setAdminCancelError("");
            }
          }}
        >
          <section className="dash-review-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-cancel-title">
            <div className="dash-drawer-head">
              <div>
                <h2 id="admin-cancel-title">Cancel request (admin)</h2>
                <p>{adminCancel.requesterName} · {adminCancel.equipmentName}</p>
              </div>
              <button
                type="button"
                className="dash-drawer-close"
                aria-label="Close cancel dialog"
                onClick={() => {
                  if (busy) return;
                  setAdminCancel(null);
                  setAdminCancelReason("");
                  setAdminCancelError("");
                }}
                disabled={busy}
              >
                ×
              </button>
            </div>
            <div className="dash-drawer-body">
              <p className="dash-review-note">Optional reason (shown to the requester). Max 300 characters.</p>
              <div className="field dash-reason-field">
                <label htmlFor="admin-cancel-reason">Reason for cancelling</label>
                <textarea
                  id="admin-cancel-reason"
                  value={adminCancelReason}
                  maxLength={300}
                  rows={4}
                  onChange={(event) => setAdminCancelReason(event.target.value)}
                />
              </div>
              {adminCancelError && <ErrorText>{adminCancelError}</ErrorText>}
            </div>
            <div className="dash-drawer-foot">
              <button
                type="button"
                className="btn-outline"
                onClick={() => {
                  if (busy) return;
                  setAdminCancel(null);
                  setAdminCancelReason("");
                  setAdminCancelError("");
                }}
                disabled={busy}
              >
                Back
              </button>
              <button
                type="button"
                className="dash-danger-btn"
                disabled={busy}
                onClick={async () => {
                  const trimmed = adminCancelReason.trim();
                  if (trimmed.length > 300) {
                    setAdminCancelError("Reason must be 300 characters or fewer.");
                    return;
                  }
                  setAdminCancelError("");
                  setBusy(true);
                  try {
                    await cancelBorrowRequestAdmin(adminCancel.id, trimmed || undefined);
                    setToast({ type: "success", message: "Request cancelled." });
                    setAdminCancel(null);
                    setAdminCancelReason("");
                    await load(filter);
                  } catch (err) {
                    setToast({ type: "error", message: err.message });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "Cancelling..." : "Confirm cancellation"}
              </button>
            </div>
          </section>
        </div>
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </DashboardLayout>
  );
}
