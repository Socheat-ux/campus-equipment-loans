import { useEffect, useId, useState } from "react";
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from "../../../../shared/rules.js";

// photo is { file, remove }; currentUrl is the photo the item already has, if any.
export default function PhotoField({ photo, onChange, currentUrl, errorId }) {
  const id = useId();
  const [problem, setProblem] = useState("");
  const [preview, setPreview] = useState("");

  useEffect(() => {
    if (!photo.file) return setPreview("");
    const url = URL.createObjectURL(photo.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo.file]);

  function pick(event) {
    const file = event.target.files?.[0] ?? null;
    const bad = file && (!PHOTO_TYPES.includes(file.type) ? "Photo must be a JPEG, PNG or WebP image." : file.size > PHOTO_MAX_BYTES ? "Photo must be 2 MB or smaller." : "");
    setProblem(bad || "");
    if (bad) event.target.value = "";
    onChange({ file: bad ? null : file, remove: photo.remove });
  }

  const shown = preview || (!photo.remove && currentUrl);
  return (
    <div className="field">
      <label htmlFor={id}>Photo (optional)</label>
      <input
        id={id}
        type="file"
        accept={PHOTO_TYPES.join(",")}
        aria-describedby={[`${id}-hint`, problem && `${id}-error`, errorId].filter(Boolean).join(" ")}
        aria-invalid={problem ? true : undefined}
        onChange={pick}
      />
      {problem && <p className="field-error" id={`${id}-error`}>{problem}</p>}
      <p className="hint" id={`${id}-hint`}>JPEG, PNG or WebP, up to 2 MB.</p>
      {(shown || (currentUrl && photo.remove)) && (
        <div className="photo-preview">
          {shown && <img src={shown} alt={preview ? "Selected photo preview" : "Current photo"} />}
          {currentUrl && !preview && (
            <button type="button" className="btn-outline" onClick={() => onChange({ ...photo, remove: !photo.remove })}>
              {photo.remove ? "Keep photo" : "Remove photo"}
            </button>
          )}
          {photo.remove && !preview && <span className="hint">The photo is removed when you save.</span>}
        </div>
      )}
    </div>
  );
}
