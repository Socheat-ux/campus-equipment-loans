// SCRUM-156 review: the shared middleware must behave exactly like the blocks it replaced in each router.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { jsonArray, jsonOnly, noStore } from "../../routes/middleware.js";

const ROUTES = new URL("../../routes/", import.meta.url);

// Minimal request and response fakes; req.is answers like Express for a JSON or non-JSON type.
const call = (mw, { method = "POST", type } = {}) => {
  const headers = type === undefined ? {} : { "content-type": type };
  const req = { method, headers, is: (t) => (/^application\/(.+\+)?json\s*(;|$)/i.test(headers["content-type"] ?? "") ? t : false) };
  const out = { status: 0, body: null, next: false, set: {} };
  const res = {
    status(code) { out.status = code; return this; },
    json(body) { out.body = body; return this; },
    set(name, value) { out.set[name] = value; return this; },
  };
  mw(req, res, () => { out.next = true; });
  return out;
};

test("jsonOnly refuses every listed method without JSON and lets other methods through", () => {
  const mw = jsonOnly(["POST", "PUT", "PATCH"]);
  for (const method of ["POST", "PUT", "PATCH"]) {
    const r = call(mw, { method, type: "text/plain" });
    assert.equal(r.status, 415, method);
    assert.deepEqual(r.body, { error: "JSON only." });
    assert.equal(r.next, false);
  }
  for (const method of ["GET", "DELETE", "HEAD", "OPTIONS"]) assert.equal(call(mw, { method, type: "text/plain" }).next, true, method);
  assert.equal(call(mw, { type: "application/json; charset=utf-8" }).next, true);
  assert.equal(call(jsonOnly(["POST"]), { method: "PUT", type: "text/plain" }).next, true, "PUT is not listed");
});

test("without allowNoType a POST with no Content-Type is refused; with it, only a missing header passes", () => {
  assert.equal(call(jsonOnly(["POST"])).status, 415);
  const admin = jsonOnly(["POST"], { allowNoType: true });
  assert.equal(call(admin).next, true, "no header at all");
  assert.equal(call(admin, { type: "" }).status, 415, "an empty header is still a header, as before");
  assert.equal(call(admin, { type: "application/x-www-form-urlencoded" }).status, 415);
  assert.equal(call(admin, { type: "multipart/form-data; boundary=x" }).status, 415);
  assert.equal(call(admin, { type: "application/json" }).next, true);
});

test("noStore sets no-store and always continues", () => {
  const r = call(noStore, { method: "GET" });
  assert.deepEqual(r.set, { "Cache-Control": "no-store" });
  assert.equal(r.next, true);
});

test("jsonArray keeps arrays, parses array text, and turns everything else into []", () => {
  const list = ["Charger"];
  assert.equal(jsonArray(list), list);
  assert.deepEqual(jsonArray('["HDMI cable","Bag"]'), ["HDMI cable", "Bag"]);
  for (const bad of [null, undefined, "", "not json", '{"a":1}', "42", "null", '"text"', 7, {}]) assert.deepEqual(jsonArray(bad), [], String(bad));
});

test("no router keeps its own copy of the shared helpers, and every router uses noStore", () => {
  const files = readdirSync(ROUTES).filter((f) => f.endsWith(".js") && f !== "middleware.js");
  assert.ok(files.length >= 8, files.join(", "));
  for (const file of files) {
    const src = readFileSync(new URL(file, ROUTES), "utf8");
    assert.doesNotMatch(src, /"Cache-Control",\s*"no-store"/, file);
    assert.doesNotMatch(src, /const jsonArray\s*=/, file);
    assert.match(src, /router\.use\(noStore\)/, file);
  }
});
