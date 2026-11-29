import { useEffect, useRef } from "react";

export default function ConfirmDialog({
  title,
  description,
  confirmLabel = "Confirm",
  busy = false,
  className = "dash-review-dialog",
  initialFocusId,
  children,
  onCancel,
  onConfirm,
}) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const latest = useRef({ busy, onCancel });
  latest.current = { busy, onCancel };

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const initialFocus = initialFocusId ? document.getElementById(initialFocusId) : cancelRef.current;
    initialFocus?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!latest.current.busy) latest.current.onCancel();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const nodes = dialogRef.current.querySelectorAll(
        "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      );
      const focusable = Array.from(nodes);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div
      className="dash-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-labelledby="role-confirm-title"
        aria-describedby="role-confirm-desc"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="dash-drawer-head">
          <div>
            <h2 id="role-confirm-title">{title}</h2>
            <p id="role-confirm-desc">{description}</p>
          </div>
        </div>
        {children && <div className="dash-drawer-body">{children}</div>}
        <div className="dash-drawer-foot">
          <button ref={cancelRef} type="button" className="btn-outline" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary dash-save-btn" disabled={busy} onClick={onConfirm}>
            {busy ? "Saving..." : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
