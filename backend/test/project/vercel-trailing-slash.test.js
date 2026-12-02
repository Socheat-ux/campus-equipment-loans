// SCRUM-135: on Vercel, "/api/equipment/" (trailing slash) misses the /api/:path* rewrite and gets index.html,
// so the frontend must call collection URLs without a trailing slash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../../frontend/src", import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.(js|jsx)$/.test(name) ? [path] : [];
});

test("no frontend API call ends in a trailing slash", () => {
  const offenders = [];
  for (const file of files(SRC)) {
    const text = readFileSync(file, "utf8");
    // request("/"), request("/", ...) and request(`/?status=...`) build "/api/<thing>/"; so does a literal "/api/<thing>/"
    // followed by a quote or "?".
    for (const m of text.matchAll(/request\(\s*["'`]\/(?:["'`]|\?)|["'`]\/api\/[a-z-]+(?:\/[a-z-]+)*\/["'`?]/g)) offenders.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(offenders, []);
});

test("vercel.json still forwards /api to the API and keeps the SPA fallback last", () => {
  const { rewrites } = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"));
  assert.equal(rewrites[0].source, "/api/:path*");
  assert.match(rewrites[0].destination, /^https:\/\/[^/]+\/api\/:path\*$/);
  assert.equal(rewrites.at(-1).destination, "/index.html");
});
