// npm run db:backup                     one encrypted backup of DATABASE_URL into ./backups, with new photos and uploads
// npm run db:backup -- --check <file>   can this backup be opened and is it complete?
// Needs TAMDAN_BACKUP_KEY and the PostgreSQL tools (PG_BIN, when they aren't on the PATH).
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env";
loadEnv();
const { backupFiles, checkBackup, writeBackup } = await import("../src/server/backup");
const { databaseUrl } = await import("../src/server/db/connection");
const { filesOutside } = await import("../src/server/files");
try {
  const at = process.argv.indexOf("--check");
  if (at > 0) {
    const m = await checkBackup(process.argv[at + 1]);
    console.log(`Good backup from ${m.madeAt}: ${Object.keys(m.rows).length} tables, up to migration ${m.lastMigration}.`);
  } else {
    const url = databaseUrl("migrations");
    if (!url) throw new Error("This needs a PostgreSQL server (DATABASE_URL). For the embedded database, copy its folder while the app is stopped.");
    fs.mkdirSync("backups", { recursive: true });
    const file = path.join("backups", `tamdan-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.tdbackup`);
    const m = await writeBackup(url, file);
    await checkBackup(file);
    console.log(`Saved ${file} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB): ${Object.keys(m.rows).length} tables, ${Object.values(m.rows).reduce((a, b) => a + b, 0)} rows. Opened again to check it.`);
    if (filesOutside()) {
      const f = await backupFiles(url, path.join("backups", "files"));
      console.log(`Photos and uploads: ${f.copied} new of ${f.total} copied to backups/files${f.missing ? `, ${f.missing} not found in the store` : ""}.`);
    }
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
