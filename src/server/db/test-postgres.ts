// Tests only: with TEST_PG_URL set, every test file works in its own database on a real PostgreSQL
// server instead of the embedded one. The embedded one runs transactions one after the other, so
// only a real server shows what happens when two people do something at the same moment.
//   TEST_PG_URL=postgres://postgres@localhost:5432/postgres npm test
// Use a server that holds nothing else. Databases are named tamdan_test_* and removed at the end.
import { randomBytes } from "node:crypto";
import type { Client } from "pg";

export const TEMPLATE = "tamdan_test_template";

function serverUrl(): URL {
  const u = new URL(process.env.TEST_PG_URL!);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error("TEST_PG_URL must be a server on this computer");
  return u;
}
export function urlOf(name: string): string {
  const u = serverUrl();
  u.pathname = `/${name}`;
  return u.toString();
}
export async function admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const mod = await import("pg");
  const c = new (mod.default ?? mod).Client({ connectionString: serverUrl().toString() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** A new database with every migration applied: a copy of the template that tests/postgres-setup.ts made. */
export async function newTestDatabase(): Promise<string> {
  const name = `tamdan_test_${process.pid}_${randomBytes(4).toString("hex")}`;
  await admin((c) => c.query(`create database ${name} template ${TEMPLATE}`));
  return urlOf(name);
}
