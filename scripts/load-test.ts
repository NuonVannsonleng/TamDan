// Many people at once, against a server on THIS computer (never a live site).
//   DATABASE_URL=postgres://… npx tsx scripts/load-test.ts http://localhost:3100 50,200
// Each number is how many people use the site at the same moment: everyone opens a page, reads for 2 to 5
// seconds, then opens the next. Uses the accounts that npm run db:seed made.
import { loadEnv } from "./env";
loadEnv();
const base = process.argv[2] ?? "http://localhost:3000";
const crowds = (process.argv[3] ?? "50,200").split(",").map(Number);
const SECONDS = 20;
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("Only a server on this computer. A load test on a live site can stop it for everyone.");
const { systemQuery, getDb } = await import("../src/server/db/index");
const { createSession } = await import("../src/server/services/accounts");

const PAGES: Record<string, string[]> = {
  "sunrise.owner": ["", "/dashboard", "/students", "/attendance", "/announcements", "/employees"],
  "sunrise.registrar": ["", "/students", "/students?q=Student 19", "/timetable", "/attendance"],
  "sunrise.finance": ["", "/finance", "/finance/invoices"],
  dara: ["", "/attendance", "/timetable", "/announcements"],
  "sunrise.student": ["", "/learners", "/timetable", "/inbox"],
  "sunrise.guardian": ["", "/learners", "/announcements", "/inbox"],
};
// Mostly families and teachers, a few in the office.
const MIX = ["sunrise.student", "sunrise.student", "sunrise.student", "sunrise.guardian", "sunrise.guardian", "sunrise.guardian", "dara", "dara", "sunrise.registrar", "sunrise.owner", "sunrise.finance"];

const users = await systemQuery<{ id: string; name: string }>("select id, split_part(email,'@',1) as name from users where email like '%@demo.tamdan.test'");
const idOf = new Map(users.map((u) => [u.name, u.id]));
const people = await Promise.all(Array.from({ length: Math.max(...crowds) }, async (_, i) => {
  const name = MIX[i % MIX.length];
  return { name, cookie: `td_session=${await createSession(idOf.get(name)!, "load test")}` };
}));
await (await getDb()).close();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function open(p: (typeof people)[number], page: string) {
  const t = performance.now();
  try {
    const r = await fetch(`${base}/w/sunrise-demo${page}`, { headers: { cookie: p.cookie }, redirect: "manual" });
    await r.text();
    return { page: page || "/", ms: performance.now() - t, status: r.status };
  } catch {
    return { page: page || "/", ms: performance.now() - t, status: 0 };
  }
}
const at = (list: number[], q: number) => Math.round(list[Math.min(list.length - 1, Math.floor(list.length * q))]);

for (const p of new Set(people.slice(0, MIX.length))) for (const page of PAGES[p.name]) {
  const r = await open(p, page); // warm up, and catch a wrong address before measuring
  if (r.status !== 200) console.log(`! ${p.name} ${r.page} answers ${r.status}`);
}
for (const n of crowds) {
  const seen: Awaited<ReturnType<typeof open>>[] = [];
  const end = Date.now() + SECONDS * 1000;
  await Promise.all(people.slice(0, n).map(async (p) => {
    await sleep(Math.random() * 3000);
    while (Date.now() < end) {
      const list = PAGES[p.name];
      seen.push(await open(p, list[Math.floor(Math.random() * list.length)]));
      await sleep(2000 + Math.random() * 3000);
    }
  }));
  const ms = seen.map((s) => s.ms).sort((a, b) => a - b);
  console.log(`${n} people: ${seen.length} pages in ${SECONDS} s, half within ${at(ms, 0.5)} ms, 95% within ${at(ms, 0.95)} ms, slowest ${at(ms, 1)} ms, failed ${seen.filter((s) => s.status !== 200).length}`);
  const byPage = Map.groupBy(seen, (s) => s.page);
  console.log("  slowest pages: " + [...byPage].map(([k, v]) => [k, at(v.map((x) => x.ms).sort((a, b) => a - b), 0.5)] as const).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${v} ms`).join(", "));
}
