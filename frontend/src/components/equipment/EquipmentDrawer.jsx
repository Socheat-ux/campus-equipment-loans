import { useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";
import { ErrorText, Field, SelectField } from "../../auth/AuthUI.jsx";
import { EQUIPMENT_CATEGORIES, EQUIPMENT_STATUS_LABELS, EQUIPMENT_STATUSES, equipmentInput } from "../../../../shared/rules.js";
import { CloseIcon } from "../Icons.jsx";
import PhotoField from "./PhotoField.jsx";

export default function EquipmentDrawer({ mode, item, onClose, onSave }) {
  const editing = mode === "edit";
  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState(item?.category ?? "");
  const [quantity, setQuantity] = useState(item ? String(item.quantity) : "");
  const [accessories, setAccessories] = useState((item?.accessories ?? []).join("\n"));
  const [status, setStatus] = useState(item?.status ?? "AVAILABLE");
  const [fields, setFields] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState({ file: null, remove: false });
  const onLoan = editing && item ? item.quantity - item.available : 0;
  const errorId = useId();
  const shown = error ? errorId : undefined;

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function submit(event) {
    event.preventDefault();
    flushSync(() => {
      setError("");
      setFields({});
    });
    const check = equipmentInput({ name, category, quantity, accessories: accessories.split("\n"), status });
    setFields(check.fields);
    if (Object.keys(check.fields).length) return setError("Please fix the fields below.");
    setBusy(true);
    try {
      await onSave(check.value, mode, photo);
    } catch (err) {
      setError(err.message);
      setFields(err.fields || {});
      setBusy(false);
    }
  }

  return (
    <div className="dash-drawer-backdrop" onMouseDown={onClose}>
      <aside
        className="dash-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="equipment-drawer-title"
        aria-describedby="equipment-drawer-desc"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="dash-drawer-head">
          <div>
            <h2 id="equipment-drawer-title">{editing ? "Edit equipment" : "Add equipment"}</h2>
            <p id="equipment-drawer-desc">
              {editing
                ? "Update the record and total quantity. Changes appear in the catalogue immediately."
                : "Add a new item to the university equipment catalogue."}
            </p>
          </div>
          <button type="button" className="dash-drawer-close" aria-label="Close" onClick={onClose}>
            <CloseIcon size={19} />
          </button>
        </div>

        <form className="dash-drawer-form" onSubmit={submit} noValidate>
          <div className="dash-drawer-body">
            <Field
              label="Equipment name"
              name="name"
              autoFocus
              errorId={shown}
              error={fields.name}
              placeholder="Enter equipment name"
              hint="Use the name students and staff will search for."
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <SelectField
              label="Category"
              name="category"
              errorId={shown}
              error={fields.category}
              hint="Choose the closest category."
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="">Select a category</option>
              {EQUIPMENT_CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SelectField>
            <Field
              label="Total quantity"
              name="quantity"
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              errorId={shown}
              error={fields.quantity}
              placeholder="Enter total quantity"
              hint={fields.quantity ? undefined : onLoan > 0 ? `${onLoan} on loan. Total must be ${onLoan} or more.` : "Quantity must be 0 or more."}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
            <div className="field dash-reason-field">
              <label htmlFor="equipment-accessories">Included accessories</label>
              <textarea
                id="equipment-accessories"
                value={accessories}
                maxLength={40 * 81}
                rows={4}
                placeholder="Enter one accessory per line"
                onChange={(event) => setAccessories(event.target.value)}
              />
              <small className="hint">One accessory per line. These become the return inspection checklist.</small>
              {fields.accessories && <small className="field-error">{fields.accessories}</small>}
            </div>
            {editing && (
              <SelectField
                label="Equipment status"
                name="status"
                errorId={shown}
                error={fields.status}
                hint="Mark as Available only after inspection or repair is complete."
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                {EQUIPMENT_STATUSES.map((value) => <option key={value} value={value}>{EQUIPMENT_STATUS_LABELS[value]}</option>)}
              </SelectField>
            )}
            <PhotoField photo={photo} onChange={setPhoto} currentUrl={editing ? item?.imageUrl : null} errorId={shown} />
            <ErrorText id={errorId}>{error}</ErrorText>
          </div>

          <div className="dash-drawer-foot">
            <button type="button" className="btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary dash-save-btn" disabled={busy}>
              {editing ? "Save changes" : "Add equipment"}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
