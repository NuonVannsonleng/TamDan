// A backup that was never restored is only a hope. Needs a PostgreSQL server and its tools (TEST_PG_URL, TEST_PG_BIN).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkBackup, restoreBackup, writeBackup } from "@/server/backup";
import { admin, TEMPLATE, urlOf } from "@/server/db/test-postgres";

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

  it("refuses a short key", async () => {
    process.env.TAMDAN_BACKUP_KEY = "short";
    await expect(writeBackup(urlOf(source), path.join(dir, "two.tdbackup"))).rejects.toThrow("TAMDAN_BACKUP_KEY");
    expect(fs.readdirSync(dir)).not.toContain("two.tdbackup");
  });
});
