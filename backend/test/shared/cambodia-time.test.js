import test from "node:test";
import assert from "node:assert/strict";
import { cambodiaDate } from "../../../shared/rules.js";

test("a UTC timestamp from 17:00 shows the next day in Cambodia", () => {
  assert.equal(cambodiaDate("2026-11-30 16:59:59"), "2026-11-30");
  assert.equal(cambodiaDate("2026-11-30 17:00:00"), "2026-12-01");
  assert.equal(cambodiaDate("2026-12-31T18:30:00.000Z"), "2027-01-01");
});

test("a missing or unreadable timestamp gives null", () => {
  for (const value of [undefined, null, "", "not a date"]) assert.equal(cambodiaDate(value), null);
});
