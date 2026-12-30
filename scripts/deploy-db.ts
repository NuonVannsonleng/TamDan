export {}; // a module, for the awaits below
// Runs before every Vercel build: applies new migrations to the production database.
// Preview builds never touch a database.
if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log("Preview build: database left alone.");
} else {
  // Migrations use the direct address: the pooled one is made for short queries.
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is missing. Connect a PostgreSQL database to this project first.");
    process.exit(1);
  }
  process.env.DATABASE_URL = url;
  const { getDb } = await import("../src/server/db/index");
  const db = await getDb();
  console.log(`Database ready (${db.engine}).`);
  await db.close();
}
