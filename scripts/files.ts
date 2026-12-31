// npm run files:move   prepares the private file store and moves files that are still in the database.
// Needs TAMDAN_FILES=supabase, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Safe to stop and start again.
import { loadEnv } from "./env";
loadEnv();
const { filesOutside, moveFilesOutside, prepareFileStore, sweepFiles } = await import("../src/server/files");
const { getDb } = await import("../src/server/db/index");
try {
  if (!filesOutside()) throw new Error("Set TAMDAN_FILES=supabase first.");
  await prepareFileStore();
  console.log(`Moved ${await moveFilesOutside()} files out of the database, removed ${await sweepFiles()} leftovers.`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
await (await getDb()).close();
