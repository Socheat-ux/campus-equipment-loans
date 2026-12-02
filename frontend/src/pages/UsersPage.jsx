import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import { roleName } from "../auth/access.js";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import { SearchIcon, UsersIcon } from "../components/Icons.jsx";
import { listUsers, setUserRole } from "../users/api.js";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import Toast from "../components/equipment/Toast.jsx";
import { ErrorText } from "../auth/AuthUI.jsx";
import { cambodiaDate, ROLES } from "../../../shared/rules.js";

// Administrators only: the route is wrapped in RoleGate and the API checks again with requireAdmin.
export default function UsersPage({ user: userProp, onLogout }) {
  const { user: sessionUser } = useAuth();
  const user = userProp ?? sessionUser;

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [menuFor, setMenuFor] = useState(null);
  const [editing, setEditing] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [editError, setEditError] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [toast, setToast] = useState(null);
  const savingRef = useRef(false);

  const closeToast = useCallback(() => setToast(null), []);
  const closeMenu = useCallback(() => setMenuFor(null), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setMenuFor(null);
    setEditing(null);
    setSavingId(null);
    setEditError("");
    setConfirm(null);
    setToast(null);
    try {
      setUsers(await listUsers());
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event) => {
      if (!event.target?.closest?.(".dash-row-actions")) closeMenu();
    };
    const onKey = (event) => {
      if (event.key === "Escape") closeMenu();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [closeMenu, menuFor]);

  // Every word typed must appear in the name, email or role, like the equipment catalogue search.
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return users.filter(
      (person) =>
        (roleFilter === "all" || person.role === roleFilter) &&
        words.every((word) => `${person.fullName} ${person.email} ${roleName(person.role)}`.toLowerCase().includes(word)),
    );
  }, [roleFilter, search, users]);

  const saveRole = useCallback(async (person, role) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSavingId(person.id);
    setEditError("");
    try {
      const saved = await setUserRole(person.id, role);
      setUsers((current) => current.map((item) => (item.id === saved.id ? saved : item)));
      setEditing(null);
      setConfirm(null);
      setToast({ type: "success", message: `Role updated successfully for ${saved.fullName}.` });
    } catch (err) {
      setEditError(err.message);
      setEditing((current) => (current ? { ...current, role: person.role } : null));
      setConfirm(null);
      setToast({ type: "error", message: err.message });
    } finally {
      savingRef.current = false;
      setSavingId(null);
    }
  }, []);

  const openRoleEditor = (person) => {
    setMenuFor(null);
    setEditError("");
    setEditing({ id: person.id, role: person.role });
  };

  const saveEdit = () => {
    if (!editing || savingRef.current) return;
    const person = users.find((item) => item.id === editing.id);
    if (!person) {
      setEditing(null);
      return;
    }
    const role = editing.role;
    if (role === person.role) {
      setEditing(null);
      setEditError("");
      return;
    }
    if (role === "admin" && person.role !== "admin") {
      setEditing(null);
      setEditError("");
      setConfirm({ id: person.id, fullName: person.fullName, role });
      return;
    }
    saveRole(person, role);
  };

  const cancelEdit = useCallback(() => {
    if (savingRef.current) return;
    setEditing(null);
    setEditError("");
  }, []);

  const cancelConfirm = useCallback(() => {
    if (savingRef.current) return;
    setConfirm(null);
  }, []);

  const editTarget = editing ? users.find((person) => person.id === editing.id) : null;
  const confirmTarget = confirm ? users.find((person) => person.id === confirm.id) : null;

  return (
    <DashboardLayout user={user} onLogout={onLogout} active="users">
      <div className="dash-page">
        <nav className="dash-breadcrumb" aria-label="Breadcrumb">
          <span>Home</span>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Users</span>
        </nav>

        <div className="dash-page-head">
          <div>
            <h1>User Management</h1>
            <p>Open a user's menu to change their role. Promoting someone to administrator asks for confirmation.</p>
          </div>
        </div>

        <section className="dash-panel" aria-labelledby="users-title">
          <div className="dash-panel-head">
            <div>
              <h2 id="users-title">Accounts</h2>
              <p>Filter the list, or open a row menu to change a role.</p>
            </div>
            <div className="dash-filters">
              <label className="dash-search">
                <SearchIcon size={17} />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Enter name or email"
                  aria-label="Search users"
                />
              </label>
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
              >
                <option value="all">All Roles</option>
                {ROLES.map((role) => (
                  <option key={role} value={role}>{roleName(role)}</option>
                ))}
              </select>
              <button type="button" className="dash-edit-btn" onClick={load} disabled={loading || savingId !== null}>
                Refresh
              </button>
            </div>
          </div>

          <div className="dash-table-wrap dash-users-table-wrap">
            <table className="dash-table" aria-label="Accounts">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Joined</th>
                  <th className="dash-actions-col" aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((person) => (
                  <tr key={person.id}>
                    <td>
                      <div className="dash-equipment-cell">
                        <span className="dash-thumb"><UsersIcon size={19} /></span>
                        <div>
                          <strong>{person.fullName}{person.id === user?.id ? " (you)" : ""}</strong>
                          <span>{person.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`dash-role dash-role-${person.role}`}>{roleName(person.role)}</span>
                    </td>
                    <td>{cambodiaDate(person.createdAt) ?? "—"}</td>
                    <td className="dash-actions-col">
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="dash-more-btn"
                          aria-label={`Actions for ${person.fullName}`}
                          aria-haspopup="menu"
                          aria-expanded={menuFor === person.id}
                          onClick={() => setMenuFor((current) => (current === person.id ? null : person.id))}
                        >
                          ⋮
                        </button>
                        {menuFor === person.id && (
                          <div className="dash-more-menu" role="menu" aria-label={`Actions for ${person.fullName}`}>
                            <button type="button" role="menuitem" autoFocus onClick={() => openRoleEditor(person)}>
                              Change Role
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td className="dash-empty" colSpan={4}>
                      {loading
                        ? "Loading users..."
                        : loadError ? (
                          <>
                            {loadError}{" "}
                            <button type="button" className="dash-clear-btn" onClick={load}>Try again</button>
                          </>
                        ) : search.trim() || roleFilter !== "all" ? "No users match that search."
                          : "No users yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="dash-panel-foot">
            <span aria-live="polite">
              Showing {filtered.length} of {users.length} accounts{search.trim() || roleFilter !== "all" ? " (filtered)" : ""}
            </span>
          </div>
        </section>
      </div>

      {editing && editTarget && (
        <ConfirmDialog
          className="dash-review-dialog dash-role-dialog"
          title="Change role"
          description={`Choose a new role for ${editTarget.fullName}. Current role: ${roleName(editTarget.role)}.`}
          confirmLabel="Save"
          initialFocusId={`edit-role-${editTarget.id}`}
          busy={savingId !== null}
          onCancel={cancelEdit}
          onConfirm={saveEdit}
        >
          <div className="field">
            <label htmlFor={`edit-role-${editTarget.id}`}>Role</label>
            <select
              id={`edit-role-${editTarget.id}`}
              value={editing.role}
              disabled={savingId !== null}
              aria-describedby={editError ? `edit-role-error-${editTarget.id}` : undefined}
              onChange={(event) => {
                setEditing((current) => ({ ...current, role: event.target.value }));
                setEditError("");
              }}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>{roleName(role)}</option>
              ))}
            </select>
            {editError && <ErrorText id={`edit-role-error-${editTarget.id}`}>{editError}</ErrorText>}
          </div>
        </ConfirmDialog>
      )}

      {confirm && confirmTarget && (
        <ConfirmDialog
          title="Promote to administrator?"
          description={`Change ${confirm.fullName} from ${roleName(confirmTarget.role)} to ${roleName(confirm.role)}? This gives the account full administrative access.`}
          confirmLabel="Confirm role change"
          busy={savingId !== null}
          onCancel={cancelConfirm}
          onConfirm={() => saveRole(confirmTarget, confirm.role)}
        />
      )}

      <Toast toast={toast} onClose={closeToast} />
    </DashboardLayout>
  );
}
