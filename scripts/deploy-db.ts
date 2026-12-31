// Runs before every Vercel build: applies new migrations to the production database.
// Preview builds never touch a database.
import { databaseUrl } from "../src/server/db/connection";

if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log("Preview build: database left alone.");
} else {
  // Migrations use the address made for long sessions: the pooled one is for short queries.
  const url = databaseUrl("migrations");
  if (!url) {
    console.error("No database address found. Connect a PostgreSQL database to this project first.");
    process.exit(1);
  }
  process.env.DATABASE_URL = url;
  const { getDb } = await import("../src/server/db/index");
  const db = await getDb();
  console.log(`Database ready (${db.engine}).`);
  await db.close();
  const { filesOutside, prepareFileStore } = await import("../src/server/files");
  if (filesOutside()) {
    await prepareFileStore();
    console.log("File store ready.");
  }
}
