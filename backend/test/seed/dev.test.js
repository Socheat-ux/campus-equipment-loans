import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../../db.js";
import { createApp } from "../../app.js";
import { seedTestAccounts, SAMPLE_EQUIPMENT, SAMPLE_NOTIFICATIONS, TEST_ACCOUNTS, TEST_PASSWORD } from "../../scripts/seed-dev.js";

const script = fileURLToPath(new URL("../../scripts/seed-dev.js", import.meta.url));

test("test accounts can log in with their role, and seeding twice keeps one row each", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  await seedTestAccounts(db);
  await seedTestAccounts(db);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM users").get()).n, TEST_ACCOUNTS.length);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM equipment").get()).n, SAMPLE_EQUIPMENT.length);
  assert.equal((await db.prepare("SELECT COUNT(*)::int AS n FROM notifications").get()).n, SAMPLE_NOTIFICATIONS.length);

  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  for (const { email, role } of TEST_ACCOUNTS) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: TEST_PASSWORD }),
    });
    assert.equal(res.status, 200, email);
    assert.equal((await res.json()).user.role, role);
  }
});

test("seeding gives sample equipment A001 and A005 rooms instead of the Main store default", async (t) => {
  const db = await openDb(":memory:");
  t.after(() => db.close());
  const insert = db.prepare("INSERT INTO equipment (name, category, quantity) VALUES (?, ?, ?)");
  await insert.run("Dell Latitude 5440 Laptop", "Laptop", 1);
  await insert.run("Epson EB-X49 Projector", "Projector", 1);

  await seedTestAccounts(db);

  const rooms = await db
    .prepare("SELECT name, location FROM equipment WHERE name IN (?, ?) ORDER BY id")
    .all("Dell Latitude 5440 Laptop", "Epson EB-X49 Projector");
  assert.deepEqual(rooms.map(({ name, location }) => ({ name, location })), [
    { name: "Dell Latitude 5440 Laptop", location: "A001" },
    { name: "Epson EB-X49 Projector", location: "A005" },
  ]);
});

test("the script refuses production and creates no database file", () => {
  const dir = mkdtempSync(join(tmpdir(), "seed-dev-"));
  try {
    const path = join(dir, "pgdata");
    const env = { ...process.env, NODE_ENV: "production" };
    delete env.DATABASE_URL; // the refusal must come before any database is opened, and never near a real one
    const run = spawnSync(process.execPath, [script, path], { env, encoding: "utf8" });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Refusing/);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
