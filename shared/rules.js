// Pure rules, no Node imports: the server and the browser both import this file.
const NAME = "[a-z]+(?:['-][a-z]+)*";
const STUDENT = new RegExp(`^${NAME}\\.${NAME}\\d{0,3}@student\\.cadt\\.edu\\.kh$`, "i");
const FACULTY = new RegExp(`^${NAME}(?:\\.${NAME})+\\d{0,3}@cadt\\.edu\\.kh$`, "i");

// Every role an account can have. The users table CHECK constraint lists the same three.
export const ROLES = ["student", "faculty", "admin"];

export const EMAIL_HELP =
  "Use your CADT email: LastName.FirstName@student.cadt.edu.kh for students, or @cadt.edu.kh for faculty.";

export function roleFor(email) {
  if (email.length > 254) return null;
  if (STUDENT.test(email)) return "student";
  if (FACULTY.test(email)) return "faculty";
  return null;
}

// Signup derives the role from the email. An administrator may change an existing account's role later,
// but only to one of the roles the database accepts.
export function roleError(role) {
  return ROLES.includes(role) ? null : `Choose one of: ${ROLES.join(", ")}.`;
}

// Keeps the email's order (family name first, Southeast Asian style). Never swapped to "First Last".
export function displayName(email) {
  return email
    .split("@")[0]
    .replace(/\d+$/, "")
    .split(".")
    .map((part) => part.replace(/(^|['-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase()))
    .join(" ");
}

export function passwordError(pw) {
  if (typeof pw !== "string" || pw.length < 8) return "Password must be at least 8 characters.";
  if (pw.length > 128) return "Password must be 128 characters or fewer.";
  if (!/\p{L}/u.test(pw) || !/\d/.test(pw)) return "Password needs at least one letter and one number.";
  return null;
}

export const EQUIPMENT_CATEGORIES = [
  "Laptop",
  "Projector",
  "Camera",
  "Audio",
  "Networking",
  "Lab",
  "Accessories",
  "Other",
];

export const EQUIPMENT_NAME_MAX = 100;
export const EQUIPMENT_ACCESSORY_MAX = 40;
export const EQUIPMENT_ACCESSORY_NAME_MAX = 80;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const EQUIPMENT_STATUSES = ["AVAILABLE", "MAINTENANCE", "INSPECTION_REQUIRED"];
export const RETURN_CONDITIONS = ["GOOD", "MINOR_DAMAGE", "DAMAGED", "MISSING_ACCESSORIES"];
export const EQUIPMENT_STATUS_BY_CONDITION = {
  GOOD: "AVAILABLE",
  MINOR_DAMAGE: "MAINTENANCE",
  DAMAGED: "MAINTENANCE",
  MISSING_ACCESSORIES: "INSPECTION_REQUIRED",
};

export const CONDITION_LABELS = {
  GOOD: "Good",
  MINOR_DAMAGE: "Minor damage",
  DAMAGED: "Damaged",
  MISSING_ACCESSORIES: "Missing accessories",
};
export const EQUIPMENT_STATUS_LABELS = {
  AVAILABLE: "Available",
  MAINTENANCE: "Maintenance",
  INSPECTION_REQUIRED: "Inspection required",
};

// Postgres text cannot hold NUL, and other control characters only garble the page. Multi-line text (purpose, reasons)
// may still use tab, newline and carriage return.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const CONTROL_OR_BREAK = /[\u0000-\u001f]/;
export const hasControlChars = (text) => typeof text === "string" && CONTROL.test(text);

export function equipmentNameError(name) {
  if (typeof name !== "string" || !name.trim()) return "Enter the equipment name.";
  if (name.trim().length > EQUIPMENT_NAME_MAX) return `Equipment name must be ${EQUIPMENT_NAME_MAX} characters or fewer.`;
  if (CONTROL_OR_BREAK.test(name.trim())) return "Equipment name cannot contain control characters.";
  return null;
}

export function equipmentCategoryError(category) {
  return EQUIPMENT_CATEGORIES.includes(category) ? null : "Choose a category.";
}

export function equipmentQuantityError(quantity) {
  if (quantity === "" || quantity === null || quantity === undefined) return "Enter a quantity.";
  if (typeof quantity !== "number" && typeof quantity !== "string") return "Quantity must be a whole number.";
  const value = Number(quantity);
  if (!Number.isFinite(value) || !Number.isInteger(value)) return "Quantity must be a whole number.";
  if (value < 0) return "Quantity must be 0 or more.";
  if (value > 100000) return "Quantity must be 100,000 or fewer.";
  return null;
}

export const BORROW_MAX_DAYS = 7;
// LK's card decision (2026-11-28): a borrow date may be at most this many days ahead of today.
export const BORROW_MAX_ADVANCE_DAYS = 7;
export const PURPOSE_MAX = 500;
export const REJECTION_REASON_MAX = 500;

// Dates are plain calendar days ("YYYY-MM-DD"), so they compare and add without a time zone getting involved.
export function parseISODate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

export function todayISO(now = new Date()) {
  // shortcut: Cambodia is UTC+7 all year with no daylight saving, revisit only if that changes.
  return new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
}

// The Cambodia calendar day of a stored timestamp. Some columns hold UTC without a zone ("YYYY-MM-DD HH:MM:SS").
export function cambodiaDate(timestamp) {
  if (typeof timestamp !== "string") return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp) ? `${timestamp.replace(" ", "T")}Z` : timestamp;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : todayISO(date);
}

export function addDaysISO(iso, days) {
  const date = parseISODate(iso);
  if (!date || !Number.isInteger(days)) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function borrowDateTooFarMessage() {
  return `Borrow date cannot be more than ${BORROW_MAX_ADVANCE_DAYS} days from today.`;
}

export function borrowDateError(value, today = todayISO()) {
  if (typeof value !== "string" || !value.trim()) return "Choose a borrow date.";
  const date = parseISODate(value.trim());
  if (!date) return "Enter a valid date.";
  if (value.trim() < today) return "Borrow date cannot be in the past.";
  const latestDate = addDaysISO(today, BORROW_MAX_ADVANCE_DAYS);
  if (latestDate && value.trim() > latestDate) return borrowDateTooFarMessage();
  return null;
}

export function purposeError(purpose) {
  if (purpose === null || purpose === undefined || purpose === "") return null;
  if (typeof purpose !== "string") return "Purpose must be text.";
  if (purpose.trim().length > PURPOSE_MAX) return `Purpose must be ${PURPOSE_MAX} characters or fewer.`;
  if (hasControlChars(purpose)) return "Purpose cannot contain control characters.";
  return null;
}

export function rejectionReasonError(reason) {
  if (typeof reason !== "string" || !reason.trim()) return "A reason is required.";
  if (reason.trim().length > REJECTION_REASON_MAX) return `Reason must be ${REJECTION_REASON_MAX} characters or fewer.`;
  if (hasControlChars(reason)) return "Reason cannot contain control characters.";
  return null;
}

// Shared by the request form and the server. The return date is calculated here; a client-sent one is ignored.
export function borrowRequestInput(body, today = todayISO()) {
  const rawId = body?.equipmentId;
  const equipmentId =
    typeof rawId === "number" || (typeof rawId === "string" && rawId.trim() !== "") ? Number(rawId) : NaN;
  const borrowDate = typeof body?.borrowDate === "string" ? body.borrowDate.trim() : "";
  const purpose = typeof body?.purpose === "string" ? body.purpose.trim() : "";

  const fields = {};
  if (!Number.isInteger(equipmentId) || equipmentId < 1) fields.equipmentId = "Choose an item to borrow.";
  const dateError = borrowDateError(borrowDate, today);
  if (dateError) fields.borrowDate = dateError;
  const textError = purposeError(purpose);
  if (textError) fields.purpose = textError;

  return {
    fields,
    value: {
      equipmentId: Number.isInteger(equipmentId) ? equipmentId : null,
      borrowDate,
      returnDate: dateError ? null : addDaysISO(borrowDate, BORROW_MAX_DAYS),
      purpose: purpose || null,
    },
  };
}

// Shared by the form and the server: returns normalised values plus a message per bad field.
export function equipmentInput(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const category = typeof body?.category === "string" ? body.category : "";
  const quantity = body?.quantity === null || body?.quantity === undefined ? "" : body.quantity;
  const rawAccessories = Array.isArray(body?.accessories)
    ? body.accessories
    : typeof body?.accessories === "string"
      ? body.accessories.split("\n")
      : [];
  const accessories = rawAccessories.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim());
  const status = body?.status === undefined || body?.status === null || body.status === "" ? "AVAILABLE" : body.status;

  const fields = {};
  const nameError = equipmentNameError(name);
  const categoryError = equipmentCategoryError(category);
  const quantityError = equipmentQuantityError(quantity);
  if (nameError) fields.name = nameError;
  if (categoryError) fields.category = categoryError;
  if (quantityError) fields.quantity = quantityError;
  if (
    (body?.accessories !== undefined && body?.accessories !== null && !Array.isArray(body.accessories) && typeof body.accessories !== "string") ||
    rawAccessories.length > EQUIPMENT_ACCESSORY_MAX ||
    rawAccessories.some((item) => typeof item !== "string" || item.trim().length > EQUIPMENT_ACCESSORY_NAME_MAX || CONTROL_OR_BREAK.test(item.trim())) ||
    new Set(accessories.map((item) => item.toLocaleLowerCase())).size !== accessories.length
  ) {
    fields.accessories = `Enter up to ${EQUIPMENT_ACCESSORY_MAX} unique accessory names, ${EQUIPMENT_ACCESSORY_NAME_MAX} characters or fewer each.`;
  }
  if (!EQUIPMENT_STATUSES.includes(status)) fields.status = "Choose an equipment status.";

  return {
    fields,
    value: {
      name,
      category,
      quantity: Number.isInteger(Number(quantity)) ? Number(quantity) : null,
      accessories,
      status: EQUIPMENT_STATUSES.includes(status) ? status : null,
    },
  };
}

export function returnInspectionInput(body, expectedAccessories = []) {
  const fields = {};
  const condition = body?.condition;
  if (!RETURN_CONDITIONS.includes(condition)) fields.condition = "Choose a valid equipment condition.";
  const rawReturned = body?.accessoriesReturned;
  const accessoriesReturned = Array.isArray(rawReturned) ? rawReturned : [];
  if (
    !Array.isArray(rawReturned) ||
    accessoriesReturned.length > EQUIPMENT_ACCESSORY_MAX ||
    accessoriesReturned.some((item) => typeof item !== "string") ||
    new Set(accessoriesReturned).size !== accessoriesReturned.length ||
    accessoriesReturned.some((item) => !expectedAccessories.includes(item))
  ) {
    fields.accessoriesReturned = "Choose only the listed accessories, without duplicates.";
  }
  const notesRaw = body?.notes;
  const notes = typeof notesRaw === "string" ? notesRaw.trim() : "";
  if (notesRaw !== undefined && notesRaw !== null && typeof notesRaw !== "string") fields.notes = "Inspection notes must be text.";
  else if (notes.length > 1000) fields.notes = "Inspection notes must be 1,000 characters or fewer.";
  else if (hasControlChars(notes)) fields.notes = "Inspection notes cannot contain control characters.";

  const returned = accessoriesReturned.filter((item) => expectedAccessories.includes(item));
  const missing = expectedAccessories.filter((item) => !returned.includes(item));
  if (condition === "MISSING_ACCESSORIES" && missing.length === 0) {
    fields.accessoriesReturned = "Mark at least one accessory as missing for this condition.";
  }
  if (condition === "GOOD" && missing.length > 0) {
    fields.accessoriesReturned = "Mark every listed accessory as returned for good condition.";
  }
  return {
    fields,
    value: { condition, accessoriesReturned: returned, accessoriesMissing: missing, notes: notes || null },
  };
}
