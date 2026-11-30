import { useEffect, useRef, useState } from "react";
import { roleName } from "../auth/access.js";
import { ChevronDownIcon, LogoutIcon } from "./Icons.jsx";

const initials = (name) =>
  String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "?";

export default function UserProfileMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const name = user?.fullName ?? "";
  const role = roleName(user?.role);
  const signOut = () => {
    setOpen(false);
    if (onLogout) onLogout();
  };

  return (
    <div className={`profile-menu${open ? " is-open" : ""}`} ref={menuRef}>
      <button
        type="button"
        className="profile-menu-trigger"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="profile-avatar" aria-hidden="true">{initials(name)}</span>
        <span className="profile-meta">
          <strong>{name}</strong>
          <small>{role}</small>
        </span>
        <ChevronDownIcon className="profile-chevron" size={16} />
      </button>
      {open && (
        <div className="profile-dropdown" role="menu">
          <div className="profile-dropdown-user">
            <strong>{name}</strong>
            <span>{role}</span>
          </div>
          <button type="button" className="profile-dropdown-logout" role="menuitem" onClick={signOut}>
            <LogoutIcon size={17} />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
