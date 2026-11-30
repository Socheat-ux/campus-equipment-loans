import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.jsx";
import { roleName } from "../auth/access.js";
import {
  DashboardIcon,
  HomeIcon,
  MenuIcon,
  ReportsIcon,
  RequestsIcon,
  UsersIcon,
} from "../components/Icons.jsx";
import BrandLogo from "../components/BrandLogo.jsx";
import UserProfileMenu from "../components/UserProfileMenu.jsx";
import "../dashboard.css";

const NAV_ITEMS = [
  { key: "home", label: "Back to Home", Icon: HomeIcon, to: "/" },
  { key: "dashboard", label: "Dashboard", Icon: DashboardIcon, to: "/dashboard" },
  { key: "overview", label: "Overview", Icon: ReportsIcon, to: "/admin/overview" },
  { key: "requests", label: "Borrow Requests", Icon: RequestsIcon, to: "/admin/requests" },
  { key: "returns", label: "Returns", Icon: RequestsIcon, to: "/admin/returns" },
  { key: "overdue", label: "Overdue Loans", Icon: RequestsIcon, to: "/admin/overdue" },
  { key: "users", label: "Users", Icon: UsersIcon, to: "/users" },
];

export default function DashboardLayout({ user: userProp, onLogout, children, active }) {
  const { user: sessionUser, logout } = useAuth();
  const user = userProp ?? sessionUser ?? {};
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const activeKey =
    active ??
    (pathname.startsWith("/admin/overview")
      ? "overview"
      : pathname.startsWith("/admin/requests")
        ? "requests"
        : pathname.startsWith("/admin/returns")
          ? "returns"
        : pathname.startsWith("/admin/overdue")
          ? "overdue"
          : "dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogout = () => {
    if (onLogout) {
      onLogout();
      return;
    }
    navigate("/", { replace: true });
    logout().catch(() => {});
  };

  return (
    <div className="dashboard">
      <aside className={`dash-sidebar${sidebarOpen ? " is-open" : ""}`}>
        <nav className="dash-nav" aria-label="Dashboard navigation">
          {NAV_ITEMS.map(({ key, label, Icon, to }) => {
            const isActive = key === activeKey;
            return (
              <button
                key={key}
                type="button"
                className={`dash-nav-item${isActive ? " is-active" : ""}`}
                disabled={!isActive && !to}
                aria-current={isActive ? "page" : undefined}
                onClick={() => {
                  setSidebarOpen(false);
                  if (to) navigate(to);
                }}
              >
                <Icon size={19} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="dash-profile">
          <span className="dash-profile-icon"><UsersIcon size={18} /></span>
          <span className="dash-profile-info">
            <strong>{user.fullName}</strong>
            <span>{roleName(user.role)}</span>
          </span>
        </div>
      </aside>

      <button
        type="button"
        className={`dash-sidebar-scrim${sidebarOpen ? " is-visible" : ""}`}
        aria-label="Close navigation"
        onClick={() => setSidebarOpen(false)}
      />

      <div className="dash-shell">
        <header className="dash-topbar">
          <button
            type="button"
            className="dash-menu-btn"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
          >
            <MenuIcon size={21} />
          </button>
          <div className="dash-topbar-brand">
            <BrandLogo className="brand-logo-dash" />
            <span>Campus Equipment Loans</span>
          </div>
          <div className="dash-topbar-spacer" />

          {(user?.fullName || user?.role) && <UserProfileMenu user={user} onLogout={handleLogout} />}
        </header>

        <main className="dash-main">{children}</main>
      </div>
    </div>
  );
}
