// npm run db:seed — load the synthetic demo institutions (local development only).
// Stop the dev server first when using the embedded PGlite database (it allows one process),
// or use the "Load demo data" button at /dev/demo while the dev server runs.
import { loadEnv } from "./env";
loadEnv();

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed demo data with NODE_ENV=production.");
  process.exit(1);
}

const { getDb } = await import("../src/server/db/index");
const { seedDemo, demoPassword } = await import("../src/server/dev/seed");
const { seedShowcase } = await import("../src/server/dev/seed-showcase");

const todayArg = process.argv.find((a) => a.startsWith("--today="))?.slice("--today=".length);
try {
  const r = await seedDemo({ today: todayArg });
  await seedShowcase({ today: todayArg });
  console.log(r.created ? `Demo data loaded (today = ${r.today}).` : "Demo data already present — added only what was missing.");
  console.table(r.accounts.map((a) => ({ institution: a.slug, role: a.role, name: a.name, email: a.email })));
  console.log(`Password for every demo account: ${process.env.TAMDAN_DEMO_PASSWORD ? "the value of TAMDAN_DEMO_PASSWORD" : demoPassword()}`);
  console.log("Or open /dev/demo (TAMDAN_DEV_TOOLS=1) to switch roles without typing a password.");
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await (await getDb().catch(() => null))?.close();
}
