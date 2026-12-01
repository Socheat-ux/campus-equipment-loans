import express, { Router } from "express";
import { requireAdmin } from "./auth.js";
import { isId, withTransaction } from "./db.js";
import { equipmentInput, PHOTO_MAX_BYTES, PHOTO_TYPES } from "../shared/rules.js";

// The subquery keeps "WHERE id = ?" unambiguous; the photo's updated_at becomes the ?v= that busts the cache on a new photo.
const selectColumns =
  "SELECT id, name, category, quantity, available, asset_id, location, accessories, status, (SELECT updated_at FROM equipment_images WHERE equipment_id = equipment.id) AS image_version FROM equipment";
// Read from the header, not req.is(), which answers false for an empty body and would hide the "empty" error.
const imageType = (req) => (req.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
// The first bytes of each format, so a file cannot claim a type it is not.
const looksLike = (type, b) =>
  type === "image/jpeg" ? b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
  : type === "image/png" ? b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  : b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";

const jsonArray = (value) => {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value ?? "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};
const asEquipment = (row) => ({
  id: row.id,
  name: row.name,
  category: row.category,
  quantity: row.quantity,
  available: row.available,
  assetId: row.asset_id,
  location: row.location,
  accessories: jsonArray(row.accessories),
  status: row.status,
  imageUrl: row.image_version ? `/api/equipment/${row.id}/image?v=${encodeURIComponent(row.image_version)}` : null,
});

export function equipmentRouter(db) {
  const router = Router();

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // The catalogue is public so visitors can browse it before signing in.
  router.get("/", async (req, res) => {
    const equipment = (await db.prepare(`${selectColumns} ORDER BY lower(name) COLLATE "C", id`).all()).map(asEquipment);
    res.json({ equipment });
  });

  router.get("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Equipment not found." });
    const row = await db.prepare(`${selectColumns} WHERE id = ?`).get(id);
    return row ? res.json({ equipment: asEquipment(row) }) : res.status(404).json({ error: "Equipment not found." });
  });

  // Public like the catalogue. The URL carries ?v=, so a new photo is a new URL and the old one can be cached for good.
  router.get("/:id/image", async (req, res) => {
    const id = Number(req.params.id);
    const row = isId(id) && (await db.prepare("SELECT mime, data FROM equipment_images WHERE equipment_id = ?").get(id));
    if (!row) return res.status(404).json({ error: "Photo not found." });
    // The CSP and sandbox keep the bytes inert if someone opens the URL directly.
    res.set({ "Content-Type": row.mime, "Cache-Control": "public, max-age=31536000, immutable", "Content-Security-Policy": "default-src 'none'; sandbox" });
    res.send(Buffer.from(row.data));
  });

  // Everything below this point may only be changed by administrators.
  router.use(requireAdmin(db));

  // Before the JSON-only check below: the photo is the one body here that is not JSON.
  router.put(
    "/:id/image",
    (req, res, next) =>
      PHOTO_TYPES.includes(imageType(req)) ? next() : res.status(415).json({ error: "Photo must be a JPEG, PNG or WebP image." }),
    (req, res, next) =>
      // The generic handler would turn the parser's 413 into "Bad request.", so it is answered here.
      express.raw({ type: PHOTO_TYPES, limit: PHOTO_MAX_BYTES })(req, res, (err) =>
        err?.type === "entity.too.large" ? res.status(413).json({ error: "Photo must be 2 MB or smaller." }) : next(err),
      ),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!isId(id) || !(await db.prepare("SELECT id FROM equipment WHERE id = ?").get(id))) {
        return res.status(404).json({ error: "Equipment not found." });
      }
      const type = imageType(req);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: "The photo file is empty." });
      if (!looksLike(type, req.body)) return res.status(400).json({ error: "The file is not a valid image of that type." });
      try {
        await db
          .prepare(
            "INSERT INTO equipment_images (equipment_id, mime, data) VALUES (?, ?, ?) ON CONFLICT (equipment_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at",
          )
          .run(id, type, req.body);
      } catch (err) {
        if (err?.code !== "23503") throw err; // the item was deleted since the check above
        return res.status(404).json({ error: "Equipment not found." });
      }
      const row = await db.prepare(`${selectColumns} WHERE id = ?`).get(id);
      // The item can still be deleted between the write and this read; its photo row went with it.
      if (!row) return res.status(404).json({ error: "Equipment not found." });
      res.json({ equipment: asEquipment(row) });
    },
  );

  router.delete("/:id/image", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id) || !(await db.prepare("SELECT id FROM equipment WHERE id = ?").get(id))) {
      return res.status(404).json({ error: "Equipment not found." });
    }
    await db.prepare("DELETE FROM equipment_images WHERE equipment_id = ?").run(id);
    res.status(204).end();
  });
  router.use((req, res, next) =>
    ["POST", "PUT", "PATCH"].includes(req.method) && !req.is("application/json")
      ? res.status(415).json({ error: "JSON only." })
      : next(),
  );

  router.post("/", async (req, res) => {
    const { fields, value } = equipmentInput(req.body);
    if (Object.keys(fields).length) return res.status(400).json({ error: "Please fix the fields below.", fields });

    const info = await db
      .prepare("INSERT INTO equipment (name, category, quantity, available, accessories, status) VALUES (?, ?, ?, ?, ?::jsonb, ?) RETURNING id")
      .run(value.name, value.category, value.quantity, value.status === "AVAILABLE" ? value.quantity : 0, JSON.stringify(value.accessories), value.status);
    const row = await db.prepare(`${selectColumns} WHERE id = ?`).get(info.lastInsertRowid);
    res.status(201).json({ equipment: asEquipment(row) });
  });

  router.put("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Equipment not found." });
    const { fields, value } = equipmentInput(req.body);

    // The row lock keeps approvals and returns on this item waiting until the new total and shelf count are written.
    // Counting the approved loans, not quantity - available, keeps the shelf right even if available ever drifted.
    const outcome = await withTransaction(db, async (db) => {
      const existing = await db.prepare("SELECT id, status, accessories FROM equipment WHERE id = ? FOR NO KEY UPDATE").get(id);
      if (!existing) return { status: 404, body: { error: "Equipment not found." } };
      if (Object.keys(fields).length) return { status: 400, body: { error: "Please fix the fields below.", fields } };
      const { n: onLoan } = await db
        .prepare("SELECT COUNT(*)::int AS n FROM borrow_requests WHERE equipment_id = ? AND status = 'approved'")
        .get(existing.id);
      if (value.quantity < onLoan) {
        const message = `Total cannot be lower than the ${onLoan} ${onLoan === 1 ? "item" : "items"} on loan.`;
        return { status: 400, body: { error: "Please fix the fields below.", fields: { quantity: message } } };
      }
      const status = Object.hasOwn(req.body ?? {}, "status") ? value.status : existing.status;
      const accessories = Object.hasOwn(req.body ?? {}, "accessories") ? value.accessories : jsonArray(existing.accessories);
      const available = status === "AVAILABLE" ? value.quantity - onLoan : 0;
      await db
        .prepare(
          "UPDATE equipment SET name = ?, category = ?, quantity = ?, available = ?, accessories = ?::jsonb, status = ?, updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') WHERE id = ?",
        )
        .run(value.name, value.category, value.quantity, available, JSON.stringify(accessories), status, existing.id);
      return { status: 200, body: { equipment: asEquipment(await db.prepare(`${selectColumns} WHERE id = ?`).get(existing.id)) } };
    });
    res.status(outcome.status).json(outcome.body);
  });

  router.delete("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isId(id)) return res.status(404).json({ error: "Equipment not found." });
    const existing = await db.prepare("SELECT id FROM equipment WHERE id = ?").get(id);
    if (!existing) return res.status(404).json({ error: "Equipment not found." });

    const linkedRequest = await db.prepare("SELECT id FROM borrow_requests WHERE equipment_id = ? LIMIT 1").get(existing.id);
    if (linkedRequest) {
      return res.status(409).json({
        error: "Cannot delete equipment that has existing borrow requests.",
      });
    }

    try {
      await db.prepare("DELETE FROM equipment WHERE id = ?").run(existing.id);
    } catch (err) {
      // A request inserted since the check above: 23001 (restrict) or 23503 (foreign key) from the ON DELETE RESTRICT.
      if (err?.code !== "23001" && err?.code !== "23503") throw err;
      return res.status(409).json({ error: "Cannot delete equipment that has existing borrow requests." });
    }
    res.status(204).end();
  });

  return router;
}
