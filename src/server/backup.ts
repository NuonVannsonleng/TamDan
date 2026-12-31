// Encrypted backups of the whole database, and restoring one into an empty database.
//
// A backup file holds every student, so it is never written unencrypted. The key is TAMDAN_BACKUP_KEY: keep it
// apart from the backups. Without it nobody can open them, not even you.
//
// File: "TDBACKUP1\n", 12 bytes iv, AES-256-GCM of (length of manifest, manifest, pg_dump custom archive), 16 bytes tag.
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";
import { connectionOptions, SUPABASE_ROOT_CA } from "./db/connection";
import { downloadFile, uploadFile } from "./files";

const MAGIC = Buffer.from("TDBACKUP1\n");
const TAG = 16;
/** Every role that a right or rule in the archive names. A host adds its own, and restoring needs them all to exist. */
const ROLES = `
  select distinct r.rolname as name from pg_roles r join (
    select (aclexplode(relacl)).grantee as id from pg_class where relnamespace='public'::regnamespace
    union select (aclexplode(attacl)).grantee from pg_attribute join pg_class c on c.oid=attrelid where relnamespace='public'::regnamespace
    union select (aclexplode(proacl)).grantee from pg_proc where pronamespace='public'::regnamespace
    union select (aclexplode(nspacl)).grantee from pg_namespace where nspname='public'
    union select (aclexplode(defaclacl)).grantee from pg_default_acl where defaclnamespace='public'::regnamespace
    union select defaclrole from pg_default_acl where defaclnamespace='public'::regnamespace
    union select unnest(polroles) from pg_policy
  ) named on named.id=r.oid order by 1`;

export interface Manifest {
  madeAt: string;
  server: string;
  lastMigration: string;
  roles: string[];
  /** Rows per table at the moment of the backup, to compare after restoring. */
  rows: Record<string, number>;
}

function backupKey(): Buffer {
  const k = process.env.TAMDAN_BACKUP_KEY ?? "";
  if (k.length < 32) throw new Error("Set TAMDAN_BACKUP_KEY to at least 32 random characters. Keep it apart from the backups.");
  return createHash("sha256").update(k).digest();
}

/** pg_dump and pg_restore, from PG_BIN or the PATH. The password goes through the environment, never the command line. */
function tool(name: "pg_dump" | "pg_restore", url: string, args: string[], stdin: "pipe" | "ignore") {
  const u = new URL(url);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PGHOST: u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGCONNECT_TIMEOUT: "15",
  };
  if (connectionOptions(url).ssl) {
    const ca = path.join(fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || "/tmp", "td-ca-")), "ca.crt");
    fs.writeFileSync(ca, SUPABASE_ROOT_CA);
    Object.assign(env, { PGSSLMODE: "verify-full", PGSSLROOTCERT: ca });
  } else if (u.searchParams.get("sslmode")) env.PGSSLMODE = u.searchParams.get("sslmode")!;
  const child = spawn(process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name, args, { env, stdio: [stdin, "pipe", "pipe"] });
  let said = "";
  child.stderr!.on("data", (d) => (said = (said + d).slice(-2000)));
  const done = new Promise<void>((ok, bad) => {
    child.on("error", (e) => bad(new Error(`${name} could not start (${(e as NodeJS.ErrnoException).code}). Install the PostgreSQL tools, or set PG_BIN to their folder.`)));
    child.on("close", (code) => (code === 0 ? ok() : bad(new Error(`${name} failed: ${said.trim()}`))));
  });
  done.catch(() => {}); // reported by whoever awaits it
  return { child, done };
}

async function connected<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client(connectionOptions(url));
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => {});
  }
}

async function countRows(c: Client): Promise<Record<string, number>> {
  const { rows } = await c.query<{ t: string }>("select tablename as t from pg_tables where schemaname='public' order by 1");
  if (!rows.length) return {};
  const counts = await c.query<{ t: string; n: string }>(rows.map(({ t }) => `select '${t}' as t, count(*) as n from public."${t}"`).join(" union all "));
  return Object.fromEntries(counts.rows.map((r) => [r.t, Number(r.n)]));
}

/** Everything in the file is from one moment, even while people go on working. */
export async function writeBackup(url: string, file: string): Promise<Manifest> {
  const key = backupKey();
  const part = `${file}.part`;
  try {
    const manifest = await connected(url, async (c) => {
      await c.query("begin isolation level repeatable read read only");
      const snapshot = (await c.query("select pg_export_snapshot() as s")).rows[0].s as string;
      const m: Manifest = {
        madeAt: new Date().toISOString(),
        server: (await c.query("show server_version")).rows[0].server_version,
        lastMigration: (await c.query("select max(name) as n from schema_migrations")).rows[0].n,
        roles: (await c.query<{ name: string }>(ROLES)).rows.map((r) => r.name),
        rows: await countRows(c),
      };
      const dump = tool("pg_dump", url, ["--format=custom", "--no-owner", "--schema=public", `--snapshot=${snapshot}`], "ignore");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const text = Buffer.from(JSON.stringify(m));
      const length = Buffer.alloc(4);
      length.writeUInt32BE(text.length);
      const out = fs.createWriteStream(part, { mode: 0o600 });
      out.write(Buffer.concat([MAGIC, iv]));
      const plain = async function* () {
        yield Buffer.concat([length, text]);
        yield* dump.child.stdout!;
      };
      await pipeline(Readable.from(plain()), cipher, out);
      await dump.done;
      fs.appendFileSync(part, cipher.getAuthTag());
      return m;
    });
    fs.renameSync(part, file); // a half-written backup never has the final name
    return manifest;
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
}

/** Decrypts into `to` and returns the manifest. The whole file is checked before anything is returned. */
async function openBackup(file: string, to?: string): Promise<Manifest> {
  const size = fs.statSync(file).size;
  const head = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(TAG);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, head, 0, head.length, 0);
    if (size < head.length + TAG || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This is not a TamDan backup.");
    fs.readSync(fd, tag, 0, TAG, size - TAG);
  } finally {
    fs.closeSync(fd);
  }
  const plain = createDecipheriv("aes-256-gcm", backupKey(), head.subarray(MAGIC.length)).setAuthTag(tag);
  let first = Buffer.alloc(0);
  let start = -1;
  const out: Writable | null = to ? fs.createWriteStream(to, { mode: 0o600 }) : null;
  try {
    await pipeline(fs.createReadStream(file, { start: head.length, end: size - TAG - 1 }), plain, async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        if (start >= 0) {
          yield chunk;
          continue;
        }
        first = Buffer.concat([first, chunk]);
        if (first.length < 4 || first.length < 4 + first.readUInt32BE(0)) continue;
        start = 4 + first.readUInt32BE(0);
        yield first.subarray(start);
      }
    }, out ?? (async function (source: AsyncIterable<Buffer>) { for await (const _ of source); }));
  } catch {
    if (to) fs.rmSync(to, { force: true });
    throw new Error("The backup can't be opened: the key is wrong, or the file is damaged.");
  }
  return JSON.parse(first.subarray(4, start).toString("utf8"));
}

export const checkBackup = (file: string) => openBackup(file);

/** Restores into an EMPTY database and compares it with the backup. Never touches one that holds tables. */
export async function restoreBackup(file: string, url: string): Promise<{ manifest: Manifest; tables: number; rows: number }> {
  await connected(url, async (c) => {
    const n = Number((await c.query("select count(*) as n from pg_tables where schemaname='public'")).rows[0].n);
    if (n > 0) throw new Error(`The database to restore into is not empty: it has ${n} tables. Create a new one.`);
  });
  const dir = fs.mkdtempSync(path.join(path.dirname(path.resolve(file)), ".restore-"));
  const archive = path.join(dir, "archive");
  try {
    const manifest = await openBackup(file, archive);
    await connected(url, async (c) => {
      // Missing roles are made without a way to sign in; they only receive the rights they had.
      for (const r of manifest.roles) if (!(await c.query("select 1 from pg_roles where rolname=$1", [r])).rowCount) await c.query(`create role ${c.escapeIdentifier(r)} nologin`);
      await c.query("do $$ begin execute format('grant tamdan_app to %I', current_user); end $$");
      await c.query("drop schema public"); // empty, and part of the archive
    });
    await tool("pg_restore", url, ["--no-owner", "--exit-on-error", "--single-transaction", `--dbname=${decodeURIComponent(new URL(url).pathname.slice(1))}`, archive], "ignore").done;
    const now = await connected(url, countRows);
    const different = [...new Set([...Object.keys(manifest.rows), ...Object.keys(now)])].filter((t) => manifest.rows[t] !== now[t]);
    if (different.length) throw new Error(`Restored, but these tables differ from the backup: ${different.join(", ")}`);
    return { manifest, tables: Object.keys(now).length, rows: Object.values(now).reduce((a, b) => a + b, 0) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ───────────── Files outside the database ─────────────

async function storedKeys(url: string): Promise<string[]> {
  return connected(url, async (c) => {
    if (!(await c.query("select to_regclass('public.stored_files') as t")).rows[0].t) return [];
    return (await c.query<{ key: string }>("select key from stored_files order by key")).rows.map((r) => r.key);
  });
}
const fileAt = (dir: string, key: string) => {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(key)) throw new Error("Unexpected name in the list of files.");
  return path.join(dir, `${key}.tdfile`);
};

/** Copies files that aren't in `dir` yet, each encrypted. A file never changes, so older copies stay good. */
export async function backupFiles(url: string, dir: string): Promise<{ copied: number; total: number; missing: number }> {
  const key = backupKey();
  const keys = await storedKeys(url);
  let copied = 0;
  let missing = 0;
  for (const k of keys) {
    const at = fileAt(dir, k);
    if (fs.existsSync(at)) continue;
    const data = await downloadFile(k);
    if (!data) {
      missing++; // deleted a moment ago, or never arrived
      continue;
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(k));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(`${at}.part`, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
    fs.renameSync(`${at}.part`, at);
    copied++;
  }
  return { copied, total: keys.length, missing };
}

/** Puts back every file that the restored database lists and the store lacks. */
export async function restoreFiles(url: string, dir: string): Promise<{ restored: number; total: number; missing: number }> {
  const key = backupKey();
  const keys = await storedKeys(url);
  let restored = 0;
  let missing = 0;
  for (const k of keys) {
    if (await downloadFile(k)) continue;
    const at = fileAt(dir, k);
    if (!fs.existsSync(at)) {
      missing++;
      continue;
    }
    const all = fs.readFileSync(at);
    const plain = createDecipheriv("aes-256-gcm", key, all.subarray(0, 12)).setAAD(Buffer.from(k)).setAuthTag(all.subarray(12, 28));
    await uploadFile(k, Buffer.concat([plain.update(all.subarray(28)), plain.final()]));
    restored++;
  }
  return { restored, total: keys.length, missing };
}
