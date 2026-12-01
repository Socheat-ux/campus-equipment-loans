import { useEffect, useId, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { flushSync } from "react-dom";
import { AuthShell, Field, SelectField, ErrorText, SuccessText } from "../auth/AuthUI.jsx";
import { applyPhoto, getEquipment, updateEquipment } from "../equipment/api.js";
import PhotoField from "../components/equipment/PhotoField.jsx";
import { EQUIPMENT_CATEGORIES, EQUIPMENT_STATUS_LABELS, EQUIPMENT_STATUSES, equipmentInput } from "../../../shared/rules.js";

export default function EquipmentEdit({ preview = false }) {
  const { id } = useParams();
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [quantity, setQuantity] = useState("");
  const [accessories, setAccessories] = useState("");
  const [status, setStatus] = useState("AVAILABLE");
  const [onLoan, setOnLoan] = useState(0);
  const [imageUrl, setImageUrl] = useState(null);
  const [photo, setPhoto] = useState({ file: null, remove: false });
  const [photoKey, setPhotoKey] = useState(0); // a new key clears the file input after a save
  const [error, setError] = useState("");
  const [fields, setFields] = useState({});
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const shown = error ? errorId : undefined;

  useEffect(() => {
    if (preview) {
      setName("Dell XPS 13 laptop");
      setCategory("Laptop");
      setQuantity("5");
      setAccessories("");
      setLoaded(true);
      return;
    }
    let live = true;
    getEquipment(id)
      .then((item) => {
        if (!live) return;
        setName(item.name);
        setCategory(item.category);
        setQuantity(String(item.quantity));
        setAccessories((item.accessories ?? []).join("\n"));
        setStatus(item.status ?? "AVAILABLE");
        setOnLoan(item.quantity - item.available);
        setImageUrl(item.imageUrl ?? null);
        setLoaded(true);
      })
      .catch((err) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [id, preview]);

  async function submit(e) {
    e.preventDefault();
    flushSync(() => {
      setError("");
      setFields({});
      setSuccess(false);
    });

    if (preview) {
      const check = equipmentInput({ name, category, quantity, accessories: accessories.split("\n"), status });
      setFields(check.fields);
      if (Object.keys(check.fields).length) return setError("Please fix the fields below.");
      setSuccess(true);
      return;
    }

    setBusy(true);
    try {
      const check = equipmentInput({ name, category, quantity, accessories: accessories.split("\n"), status });
      setFields(check.fields);
      if (Object.keys(check.fields).length) {
        setError("Please fix the fields below.");
        return;
      }
      const item = await updateEquipment(id, check.value);
      setName(item.name);
      setQuantity(String(item.quantity));
      setOnLoan(item.quantity - item.available);
      // The changes are saved at this point, so a failed photo is reported on its own.
      let final = item;
      if (photo.file || photo.remove) {
        try {
          final = await applyPhoto(item, photo);
        } catch (err) {
          return setError(`The changes were saved, but the photo was not updated: ${err.message}`);
        } finally {
          setPhoto({ file: null, remove: false });
          setPhotoKey((n) => n + 1);
        }
      }
      setImageUrl(final.imageUrl ?? null);
      setSuccess(true);
    } catch (err) {
      setError(err.message);
      setFields(err.fields || {});
      // A refused save may mean the loans changed, so refresh the hint to match the server's message.
      setBusy(false); // the form is usable again while the hint refreshes
      if (err.status === 400) await getEquipment(id).then((item) => setOnLoan(item.quantity - item.available), () => {});
    } finally {
      setBusy(false);
    }
  }

  if (!loaded && error) {
    return (
      <AuthShell title="Edit equipment" subtitle="Update an item in the campus equipment catalogue." wide>
        <ErrorText id={errorId}>{error}</ErrorText>
        <p className="switch">
          <Link to="/">Back to dashboard</Link>
        </p>
      </AuthShell>
    );
  }

  if (!loaded) {
    return (
      <AuthShell title="Edit equipment" subtitle="Update an item in the campus equipment catalogue." wide>
        <p className="hint">Loading equipment…</p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Edit equipment" subtitle="Update an item in the campus equipment catalogue." wide>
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
          hint={onLoan > 0 ? `${onLoan} on loan. Total must be ${onLoan} or more.` : "Quantity must be 0 or more."}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <div className="field">
          <label htmlFor="equipment-accessories">Included accessories</label>
          <textarea id="equipment-accessories" value={accessories} onChange={(event) => setAccessories(event.target.value)} rows={4} placeholder="Enter one accessory per line" />
          <small className="hint">These become the return inspection checklist.</small>
          {fields.accessories && <small className="field-error">{fields.accessories}</small>}
        </div>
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
        <PhotoField key={photoKey} photo={photo} onChange={setPhoto} currentUrl={imageUrl} errorId={shown} />
        <ErrorText id={errorId}>{error}</ErrorText>
        <SuccessText>{success && "Changes saved."}</SuccessText>
        <button className="btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving changes" : "Save changes"}
        </button>
      </form>
      <p className="switch">
        <Link to="/">Cancel</Link>
      </p>
    </AuthShell>
  );
}
