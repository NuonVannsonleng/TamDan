// Database access. Two engines behind one small interface:
//  - PGlite (embedded PostgreSQL 17, default for local development and tests)
//  - node-postgres when a database address is set (connection.ts)
// All workspace data access goes through tenantTx(), which switches to the non-privileged
// role tamdan_app and sets app.institution_id so row-level security filters every statement.
import fs from "node:fs";
import path from "node:path";
import { AppError } from "../errors";
import { connectionOptions, databaseUrl } from "./connection";

export type Row = Record<string, unknown>;
export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Database extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  engine: "pglite" | "postgres";
}

// Return DATE and TIME columns as plain strings ("2026-12-21", "09:00:00") so calendar dates
// never shift with the server time zone.
const DATE_OID = 1082;
const TIME_OID = 1083;
// BIGINT holds money in minor units. Both engines return it as a number; a value a JavaScript
// number can't hold exactly is refused instead of being rounded.
const INT8_OID = 20;
function parseInt8(v: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error("bigint value outside the exact number range");
  return n;
}

async function createPglite(dataDir: string | undefined): Promise<Database> {
  const { PGlite, types } = await import("@electric-sql/pglite");
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    acquireLock(dataDir);
  }
  // PGlite 0.6.3 ignores constructor-level parsers, so they are passed with every query.
  const parsers = { [DATE_OID]: (v: string) => v, [TIME_OID]: (v: string) => v, [INT8_OID]: parseInt8 };
  const pg = new PGlite(dataDir, { parsers });
  void types;
  await pg.waitReady;
  type PgQ = { query: (s: string, p?: unknown[], o?: { parsers?: typeof parsers }) => Promise<{ rows: unknown[] }> };
  const wrap = (q: PgQ): Queryable => ({
    async query<T>(sql: string, params?: unknown[]) {
      const r = await q.query(sql, params as unknown[], { parsers });
      return { rows: r.rows as T[] };
    },
  });
  return {
    engine: "pglite",
    ...wrap(pg),
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))),
    exec: async (sql) => {
      await pg.exec(sql);
    },
    close: async () => {
      await pg.close();
      if (dataDir) releaseLock(dataDir);
    },
  };
}

export async function createPostgres(url: string): Promise<Database> {
  const pgmod = await import("pg");
  const pgLib = (pgmod as unknown as { default: typeof import("pg") }).default ?? pgmod;
  pgLib.types.setTypeParser(DATE_OID, (v: string) => v);
  pgLib.types.setTypeParser(TIME_OID, (v: string) => v);
  pgLib.types.setTypeParser(INT8_OID, parseInt8);
  const pool = new pgLib.Pool({ ...connectionOptions(url), max: process.env.VERCEL ? 5 : 10, idleTimeoutMillis: process.env.VERCEL ? 5_000 : 30_000 });
  // The server may close an idle connection. Without a listener that would end the whole process.
  pool.on("error", (e) => console.error("[db] idle connection lost:", e.name));
  return {
    engine: "postgres",
    async query<T>(sql: string, params?: unknown[]) {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows as T[] };
    },
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn({
          async query<R>(sql: string, params?: unknown[]) {
            const r = await client.query(sql, params as unknown[]);
            return { rows: r.rows as R[] };
          },
        });
        await client.query("commit");
        return result;
      } catch (e) {
        await client.query("rollback").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
}

// A second process opening the same PGlite directory would corrupt it. Refuse loudly instead.
function lockPath(dir: string) {
  return path.join(dir, "..", path.basename(dir) + ".lock");
}
function acquireLock(dir: string) {
  const lp = lockPath(dir);
  if (fs.existsSync(lp)) {
    const pid = Number(fs.readFileSync(lp, "utf8"));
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
      throw new Error(
        `The local database (${dir}) is in use by process ${pid}. Stop the dev server before running database scripts, or set DATABASE_URL to use a PostgreSQL server.`,
      );
    }
  }
  fs.writeFileSync(lp, String(process.pid));
  const release = () => releaseLock(dir);
  process.once("exit", release);
}
function releaseLock(dir: string) {
  try {
    const lp = lockPath(dir);
    if (fs.existsSync(lp) && fs.readFileSync(lp, "utf8") === String(process.pid)) fs.unlinkSync(lp);
  } catch {
    /* ignore */
  }
}

type GlobalDb = { __tamdanDb?: Promise<Database> };
const g = globalThis as unknown as GlobalDb;

export function getDb(): Promise<Database> {
  if (!g.__tamdanDb) {
    g.__tamdanDb = (async () => {
      const url = process.env.NODE_ENV === "test" && process.env.TEST_PG_URL ? await (await import("./test-postgres")).newTestDatabase() : databaseUrl();
      const onVercel = !!process.env.VERCEL && !!process.env.NEXT_RUNTIME;
      if (onVercel && !url) throw new Error("No database address found: connect a PostgreSQL database to this Vercel project.");
      const db =
        url && url.length > 0
          ? await createPostgres(url)
          : await createPglite(
              process.env.TAMDAN_DB === "memory"
                ? undefined
                : // Runtime data directory, not a build input: keep Turbopack from tracing the project.
                  path.resolve(/*turbopackIgnore: true*/ process.env.PGLITE_DIR || "./.data/pglite"),
            );
      // On Vercel the build applies migrations (scripts/deploy-db.ts), not every new instance.
      if (!onVercel) await (await import("./migrate")).migrate(db);
      return db;
    })();
    g.__tamdanDb.catch(() => {
      g.__tamdanDb = undefined;
    });
  }
  return g.__tamdanDb;
}

/** Replace the shared database (tests only). */
export async function resetDbForTests(): Promise<Database> {
  if (g.__tamdanDb) {
    const old = await g.__tamdanDb.catch(() => null);
    await old?.close().catch(() => {});
  }
  g.__tamdanDb = undefined;
  return getDb();
}

/** Privileged access: authentication, invitations by token, platform console. Server-only. */
export async function systemQuery<T = Row>(sql: string, params?: unknown[]): Promise<T[]> {
  const db = await getDb();
  return (await db.query<T>(sql, params)).rows;
}

/**
 * The time by the database's clock. Use it to compare with times the database wrote itself: the web server's
 * clock can be behind. Rounded up, because a Date has no parts of a millisecond.
 */
export async function dbNow(): Promise<Date> {
  const [r] = await systemQuery<{ t: Date }>("select date_trunc('milliseconds', clock_timestamp()) + interval '1 millisecond' as t");
  return new Date(r.t);
}

export async function systemTx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const db = await getDb();
  return db.transaction(fn);
}

/** Refusals raised by the plan guard in migration 0008 and other triggers → what the person is told. */
const PLAN_ERRORS: Record<string, string> = {
  TD001: "error.planReadOnly",
  TD002: "error.planModule",
  TD003: "error.planStudentLimit",
  TD004: "error.planCampusLimit",
  TD005: "privacy.erase.already", // migration 0017
};
function planError(e: unknown): unknown {
  const key = PLAN_ERRORS[(e as { code?: string })?.code ?? ""];
  return key ? new AppError("forbidden", key) : e;
}

/**
 * Run fn inside a transaction restricted to one institution by row-level security, and to what its
 * TamDan plan allows by the plan guard (read-only state, modules, student and campus limits).
 * Every workspace read and write must go through here. The plan is read again each time, so a
 * change takes effect on the next request.
 */
export async function tenantTx<T>(
  scope: { institutionId: string; userId: string | null },
  fn: (tx: Queryable) => Promise<T>,
): Promise<T> {
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      await tx.query(
        `select set_config('app.institution_id', $1::text, true), set_config('app.user_id', $2::text, true),
                set_config('app.plan_read_only', case when coalesce(s.state, 'read_only') = 'read_only' then '1' else '' end, true),
                set_config('app.plan_modules', case when s.modules is null then '' else '=' || array_to_string(s.modules, ',') end, true),
                set_config('app.student_limit', coalesce(s.student_limit::text, ''), true),
                set_config('app.campus_limit', coalesce(s.campus_limit::text, ''), true),
                set_config('role', 'tamdan_app', true) -- last: "set local role" without another trip to the database
           from (select 1) x left join plan_status($1::uuid) s on true`,
        [scope.institutionId, scope.userId ?? ""],
      );
      return fn(tx);
    });
  } catch (e) {
    throw planError(e);
  }
}

export async function one<T>(q: Queryable, sql: string, params?: unknown[]): Promise<T | null> {
  const r = await q.query<T>(sql, params);
  return r.rows[0] ?? null;
}
export async function many<T>(q: Queryable, sql: string, params?: unknown[]): Promise<T[]> {
  return (await q.query<T>(sql, params)).rows;
}
