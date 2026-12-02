// SCRUM-26: after the Nov 30 merge, "Record return" called markReturned(request), which reads the open dialog's state
// and silently did nothing, so no return could be recorded. The button must open the inspection dialog instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../../../frontend/src/pages/AdminBorrowRequests.jsx", import.meta.url), "utf8");

test("the Record return button opens the inspection dialog", () => {
  const button = /<button[^>]*onClick=\{([^}]*\})[^>]*>\s*Record return\s*<\/button>/.exec(page);
  assert.ok(button, "a Record return button exists");
  assert.match(button[1], /openReturn\(request\)/);
});

test("only the dialog's confirm button submits the return", () => {
  const calls = [...page.matchAll(/markReturned\b/g)].length;
  const declared = /const markReturned = async \(\) =>/.test(page);
  assert.ok(declared, "markReturned takes no argument and reads the open dialog");
  // One declaration plus the dialog's onClick={markReturned}; any other use would bypass the inspection.
  assert.equal(calls, 2);
  assert.match(page, /onClick=\{markReturned\}/);
});
