// npm run db:restore -- <file>   restores a backup into the EMPTY database at RESTORE_URL and compares every table.
// It never uses DATABASE_URL, so it can't overwrite the database you are working with.
import { loadEnv } from "./env";
loadEnv();
const { restoreBackup } = await import("../src/server/backup");
try {
  const file = process.argv[2];
  const url = process.env.RESTORE_URL;
  if (!file || !url) throw new Error("Usage: RESTORE_URL=postgres://… npm run db:restore -- backups/<file>");
  const r = await restoreBackup(file, url);
  console.log(`Restored the backup from ${r.manifest.madeAt}: ${r.tables} tables and ${r.rows} rows, all as in the backup.`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
