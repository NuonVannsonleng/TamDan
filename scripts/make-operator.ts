// Grant the TamDan platform-operator flag to an existing account (local administration).
// Usage: npx tsx scripts/make-operator.ts someone@example.test   (stop the dev server first when using PGlite)
import { loadEnv } from "./env";
loadEnv();
const { getDb, systemQuery } = await import("../src/server/db/index");
const email = (process.argv[2] ?? "").toLowerCase();
if (!email) {
  console.error("Usage: npx tsx scripts/make-operator.ts <email>");
  process.exit(1);
}
const rows = await systemQuery<{ id: string }>("update users set is_platform_operator=true where lower(email)=$1 returning id", [email]);
console.log(rows.length ? `Platform operator granted to ${email}.` : `No account found for ${email}.`);
await (await getDb()).close();
