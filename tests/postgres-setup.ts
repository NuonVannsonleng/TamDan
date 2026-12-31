// Runs once before all tests. Does nothing unless TEST_PG_URL asks for a real PostgreSQL server.
import { admin, TEMPLATE, urlOf } from "../src/server/db/test-postgres";
import { createPostgres } from "../src/server/db/index";
import { migrate } from "../src/server/db/migrate";

const removeAll = () =>
  admin(async (c) => {
    const { rows } = await c.query<{ datname: string }>("select datname from pg_database where datname like 'tamdan\\_test\\_%'");
    for (const r of rows) await c.query(`drop database if exists ${r.datname} with (force)`);
  });

export default async function setup() {
  if (!process.env.TEST_PG_URL) return;
  await removeAll();
  await admin((c) => c.query(`create database ${TEMPLATE}`));
  const db = await createPostgres(urlOf(TEMPLATE));
  await migrate(db);
  await db.close();
  return removeAll;
}
