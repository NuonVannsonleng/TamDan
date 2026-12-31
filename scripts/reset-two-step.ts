// Turns two-step sign-in off for one account whose owner lost both the phone and the recovery codes.
// First make sure that the person asking really is the owner: call a number you already know.
// Usage: npx tsx --conditions=react-server scripts/reset-two-step.ts someone@example.test   (stop the dev server first when using PGlite)
import { loadEnv } from "./env";
loadEnv();
const { getDb, systemTx, one } = await import("../src/server/db/index");
const { removeTwoStep } = await import("../src/server/services/two-step");
const email = (process.argv[2] ?? "").toLowerCase();
if (!email) {
  console.error("Usage: npx tsx --conditions=react-server scripts/reset-two-step.ts <email>");
  process.exit(1);
}
const done = await systemTx(async (tx) => {
  const u = await one<{ id: string }>(tx, "select id from users where lower(email)=$1", [email]);
  if (!u || !(await removeTwoStep(tx, u.id, null))) return false;
  await tx.query("update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null", [u.id]);
  return true;
});
console.log(done ? "Two-step sign-in is off for this account, and all its devices are signed out." : "No account with two-step sign-in found for this address.");
await (await getDb()).close();
