import fs from "node:fs";
import path from "node:path";
import type { Database } from "./index";

/** Apply SQL files in db/migrations in name order, each once, each in its own transaction. */
export async function migrate(db: Database): Promise<string[]> {
  const table = "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())";
  // Two servers that start together take turns; the second finds the work done.
  const turn = "select pg_advisory_xact_lock(7265331)";
  if (db.engine === "pglite") await db.exec(table);
  else await db.transaction(async (tx) => void (await tx.query(turn), await tx.query(table)));
  const dir = path.resolve(process.cwd(), "db/migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    if (db.engine === "pglite") {
      // PGlite's exec supports multi-statement scripts inside an explicit transaction.
      await db.exec(`begin;\n${sql}\n;insert into schema_migrations(name) values ('${f}');\ncommit;`);
    } else {
      await db.transaction(async (tx) => {
        await tx.query(turn);
        if ((await tx.query("select 1 from schema_migrations where name=$1", [f])).rows.length) return;
        await tx.query(sql);
        await tx.query("insert into schema_migrations(name) values ($1)", [f]);
      });
    }
    applied.push(f);
  }
  return applied;
}
