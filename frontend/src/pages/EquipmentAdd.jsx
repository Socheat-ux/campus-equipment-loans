import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { flushSync } from "react-dom";
import { AuthShell, Field, SelectField, ErrorText, SuccessText } from "../auth/AuthUI.jsx";
import { applyPhoto, createEquipment } from "../equipment/api.js";
import PhotoField from "../components/equipment/PhotoField.jsx";
import { EQUIPMENT_CATEGORIES, equipmentInput } from "../../../shared/rules.js";

export default function EquipmentAdd({ preview = false }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [quantity, setQuantity] = useState("");
  const [accessories, setAccessories] = useState("");
  const [photo, setPhoto] = useState({ file: null, remove: false });
  const [photoKey, setPhotoKey] = useState(0); // a new key clears the file input after a save
  const [error, setError] = useState("");
  const [fields, setFields] = useState({});
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const shown = error ? errorId : undefined;

  async function submit(e) {
    e.preventDefault();
    flushSync(() => {
      setError("");
      setFields({});
      setSuccess(false);
    });

    if (preview) {
      const check = equipmentInput({ name, category, quantity, accessories: accessories.split("\n") });
      setFields(check.fields);
      if (Object.keys(check.fields).length) return setError("Please fix the fields below.");
      setSuccess(true);
      setName("");
      setCategory("");
      setQuantity("");
      setAccessories("");
      return;
    }

    setBusy(true);
    try {
      const check = equipmentInput({ name, category, quantity, accessories: accessories.split("\n") });
      setFields(check.fields);
      if (Object.keys(check.fields).length) {
        setError("Please fix the fields below.");
        return;
      }
      const saved = await createEquipment(check.value);
      setName("");
      setCategory("");
      setQuantity("");
      setAccessories("");
      const hadPhoto = Boolean(photo.file);
      setPhoto({ file: null, remove: false });
      setPhotoKey((n) => n + 1);
      // The item exists now, so a failed photo must not send the admin back to add it twice.
      if (hadPhoto) {
        try {
          await applyPhoto(saved, photo);
        } catch (err) {
          return setError(`The equipment was added without its photo: ${err.message} Open Edit on the dashboard to add the photo again.`);
        }
      }
      setSuccess(true);
    } catch (err) {
      setError(err.message);
      setFields(err.fields || {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Add equipment" subtitle="Add a new item to the campus equipment catalogue." wide>
      <form onSubmit={submit} noValidate>
        <Field
          label="Equipment name"
          name="name"
          errorId={shown}
          error={fields.name}
          placeholder="Enter equipment name"
          hint="Use the name students and staff will search for."
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <SelectField
          label="Category"
          name="category"
          errorId={shown}
          error={fields.category}
          hint="Choose the closest category."
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">Select a category</option>
          {EQUIPMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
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
          hint="Quantity must be 0 or more."
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <div className="field">
          <label htmlFor="equipment-accessories">Included accessories</label>
          <textarea id="equipment-accessories" value={accessories} onChange={(event) => setAccessories(event.target.value)} rows={4} placeholder="Enter one accessory per line" />
          <small className="hint">These become the return inspection checklist.</small>
          {fields.accessories && <small className="field-error">{fields.accessories}</small>}
        </div>
        <PhotoField key={photoKey} photo={photo} onChange={setPhoto} errorId={shown} />
        <ErrorText id={errorId}>{error}</ErrorText>
        <SuccessText>{success && "Equipment added successfully."}</SuccessText>
        <button className="btn-primary" type="submit" disabled={busy}>
          {busy ? "Adding equipment" : "Add equipment"}
        </button>
      </form>
      <p className="switch">
        <Link to="/">Back to dashboard</Link>
      </p>
    </AuthShell>
  );
}
