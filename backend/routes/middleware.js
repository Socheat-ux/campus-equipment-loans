// Small helpers that every router shares.

// API answers depend on who is signed in, so no browser or proxy may keep a copy.
export const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

// A plain HTML form from another site cannot post JSON, so only JSON reaches the handlers.
// allowNoType lets a request with no Content-Type at all through (older clients send an empty body).
export const jsonOnly = (methods, { allowNoType = false } = {}) => (req, res, next) =>
  methods.includes(req.method) && !(allowNoType && req.headers["content-type"] === undefined) && !req.is("application/json")
    ? res.status(415).json({ error: "JSON only." })
    : next();

// A JSON column can come back as an array or as its text. Anything that is not an array becomes [].
export const jsonArray = (value) => {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value ?? "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};
