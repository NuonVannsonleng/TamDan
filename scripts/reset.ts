// npm run db:reset — start again with an empty local database (development only).
//   Embedded PGlite (no DATABASE_URL): deletes the local data directory (default ./.data/pglite).
//   PostgreSQL server (DATABASE_URL set) or --demo-only: removes only the demo institutions and
//   demo accounts; real data is never touched.
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env";
loadEnv();

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to reset with NODE_ENV=production.");
  process.exit(1);
}

const demoOnly = process.argv.includes("--demo-only") || !!process.env.DATABASE_URL;

if (demoOnly) {
  const { getDb } = await import("../src/server/db/index");
  const { resetDemo } = await import("../src/server/dev/seed");
  try {
    const r = await resetDemo();
    console.log(`Removed ${r.institutions} demo institution(s) and ${r.users} demo account(s).`);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await (await getDb().catch(() => null))?.close();
  }
} else {
  const dir = path.resolve(process.env.PGLITE_DIR || "./.data/pglite");
  const lock = path.join(dir, "..", path.basename(dir) + ".lock");
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, "utf8"));
    let alive = false;
    try {
      if (pid && pid !== process.pid) {
        process.kill(pid, 0);
        alive = true;
      }
    } catch {
      alive = false;
    }
    if (alive) {
      console.error(`The local database is in use by process ${pid}. Stop the dev server first (or run with --demo-only from /dev/demo instead).`);
      process.exit(1);
    }
    fs.rmSync(lock, { force: true });
  }
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`Deleted the local database at ${dir}. It is recreated (with migrations) on next start; run npm run db:seed for demo data.`);
  } else {
    console.log(`No local database at ${dir}; nothing to delete.`);
  }
}
