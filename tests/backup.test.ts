// A backup that was never restored is only a hope. Needs a PostgreSQL server and its tools (TEST_PG_URL, TEST_PG_BIN).
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backupFiles, checkBackup, restoreBackup, restoreFiles, writeBackup } from "@/server/backup";
import { admin, TEMPLATE, urlOf } from "@/server/db/test-postgres";
import { startFileStore } from "./file-store";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tamdan-backup-"));
const file = path.join(dir, "one.tdbackup");
const source = `tamdan_test_${process.pid}_backup`;
const empty = `tamdan_test_${process.pid}_restored`;
const hostRole = `Host role ${process.pid}`;
const key = "a test key that is long enough to be used 1";

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe.runIf(process.env.TEST_PG_URL && process.env.TEST_PG_BIN)("backup and restore", () => {
  beforeAll(async () => {
    process.env.TAMDAN_BACKUP_KEY = key;
    process.env.PG_BIN = process.env.TEST_PG_BIN;
    await admin(async (c) => {
      await c.query(`create database ${source} template ${TEMPLATE}`);
      await c.query(`create database ${empty}`);
    });
    // Like a host that gives rights to its own roles: the server to restore into doesn't have them.
    const c = new Client(urlOf(source));
    await c.connect();
    await c.query(`create role "${hostRole}" nologin; grant usage on schema public to "${hostRole}"; grant select on people to "${hostRole}"`);
    await writeBackup(urlOf(source), file);
    await c.query(`drop owned by "${hostRole}"; drop role "${hostRole}"`);
    await c.end();
  });
  afterAll(() => admin((c) => c.query(`drop database if exists ${empty} with (force)`).then(() => c.query(`drop role if exists "${hostRole}"`))));

  it("restores every table into an empty database, and only there", async () => {
    await expect(restoreBackup(file, urlOf(source))).rejects.toThrow("not empty");
    const r = await restoreBackup(file, urlOf(empty));
    expect(r.manifest.roles).toEqual(expect.arrayContaining([hostRole, "tamdan_app"]));
    expect(r.tables).toBe(Object.keys(r.manifest.rows).length);
    expect(r.manifest.rows.schema_migrations).toBe(fs.readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).length);
  });

  it("can't be read without the key, and notices a changed file", async () => {
    expect(fs.readFileSync(file).includes(Buffer.from("schema_migrations"))).toBe(false);
    process.env.TAMDAN_BACKUP_KEY = key.replace("1", "2");
    await expect(checkBackup(file)).rejects.toThrow("can't be opened");
    process.env.TAMDAN_BACKUP_KEY = key;
    const bytes = fs.readFileSync(file);
    bytes[bytes.length >> 1] ^= 1;
    const changed = path.join(dir, "changed.tdbackup");
    fs.writeFileSync(changed, bytes);
    await expect(checkBackup(changed)).rejects.toThrow("can't be opened");
    await expect(checkBackup(file)).resolves.toBeTruthy();
  });

  it("copies photos and uploads too, encrypted, and puts missing ones back", async () => {
    process.env.TAMDAN_BACKUP_KEY = key;
    const store = await startFileStore();
    const names = [1, 2].map(() => `${randomUUID()}/${randomUUID()}`);
    const c = new Client(urlOf(empty)); // the restored database of the first test
    await c.connect();
    for (const k of names) await c.query("insert into stored_files (key, bytes) values ($1, 5)", [k]);
    await c.end();
    names.forEach((k, i) => store.objects.set(k, Buffer.from(`photo${i}`)));
    const at = path.join(dir, "files");
    expect(await backupFiles(urlOf(empty), at)).toEqual({ copied: 2, total: 2, missing: 0 });
    expect(await backupFiles(urlOf(empty), at)).toEqual({ copied: 0, total: 2, missing: 0 });
    expect(fs.readFileSync(path.join(at, `${names[0]}.tdfile`)).includes("photo")).toBe(false);
    store.objects.delete(names[1]);
    expect(await restoreFiles(urlOf(empty), at)).toEqual({ restored: 1, total: 2, missing: 0 });
    expect(store.objects.get(names[1])!.toString()).toBe("photo1");
    await store.close();
  });

  it("refuses a short key", async () => {
    process.env.TAMDAN_BACKUP_KEY = "short";
    await expect(writeBackup(urlOf(source), path.join(dir, "two.tdbackup"))).rejects.toThrow("TAMDAN_BACKUP_KEY");
    expect(fs.readdirSync(dir)).not.toContain("two.tdbackup");
  });
});
