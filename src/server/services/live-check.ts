// "Ready for real schools?" in the platform console: looks at the settings of the site it runs on.
// It never shows a secret, only whether it is there. What a program can't see is a "look" item.
import { systemQuery } from "../db";
import { assertOperator } from "../access/operator";
import { appUrl, devToolsEnabled } from "../auth/mail";
import { canKeepSecrets } from "../auth/secret-box";
import { isDemoSite } from "../demo-site";
import { filesOutside } from "../files";
import type { UserRow } from "./accounts";
import { askBakong, paymentRules, tokenEnds, type PaymentRules } from "./khqr-provider";
import { rateLimit } from "../auth/rate-limit";
import { botSettings, telegramWanted } from "./telegram";

export const LIVE_CHECKS = ["demo", "demoData", "address", "secretKey", "scheduler", "operators", "walls", "files", "seller", "email", "legal", "backups", "plans", "payments", "telegram"] as const;
export type LiveCheckId = (typeof LIVE_CHECKS)[number];
/** ok: checked and right. fix: checked and not right. look: only a person can tell. */
export type LiveCheckState = "ok" | "fix" | "look";

export async function liveChecks(user: UserRow | null, legalReviewed: boolean): Promise<{ id: LiveCheckId; state: LiveCheckState }[]> {
  assertOperator(user);
  const e = process.env;
  const [db] = await systemQuery<{ demo: boolean; operators: number; unsafe: number; open: number; api: number; seller: boolean }>(
    `select exists (select 1 from institutions where is_demo) or exists (select 1 from users where email like '%@demo.tamdan.test') as demo,
            (select count(*)::int from users where is_platform_operator) as operators,
            (select count(*)::int from users u where is_platform_operator
               and not exists (select 1 from user_two_step s where s.user_id=u.id and s.confirmed_at is not null)) as unsafe,
            (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p') and not relrowsecurity
               and relname <> 'schema_migrations') as open,
            (select count(*)::int from pg_class c join pg_roles r on r.rolname in ('anon','authenticated','service_role')
              where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v') and has_table_privilege(r.oid, c.oid, 'select,insert,update,delete')) as api,
            (select btrim(coalesce(seller_details,'')) <> '' from platform_settings) as seller`,
  );
  const pay = paymentState();
  const is = (ok: boolean): LiveCheckState => (ok ? "ok" : "fix");
  const state: Record<LiveCheckId, LiveCheckState> = {
    demo: is(!isDemoSite() && !devToolsEnabled()),
    demoData: is(!db.demo),
    address: is(appUrl("").startsWith("https://")),
    secretKey: is(canKeepSecrets() && (e.TAMDAN_SECRET_KEY ?? "").length >= 32),
    // A long-running server does the due work itself; serverless hosting needs the scheduler.
    scheduler: is((e.CRON_SECRET ?? "").length >= 16 || (!e.VERCEL && e.TAMDAN_MESSAGE_WORKER !== "0")),
    operators: is(db.operators > 0 && db.unsafe === 0),
    walls: is(db.open === 0 && db.api === 0),
    files: is(filesOutside()),
    seller: is(db.seller),
    email: "fix", // sendMail() is simulated. Change this together with the real provider.
    legal: is(legalReviewed),
    backups: "look",
    plans: "look",
    payments: !pay.on ? "ok" : pay.problem ? "fix" : "look",
    telegram: !telegramWanted() ? "ok" : botSettings() ? "look" : "fix",
  };
  return LIVE_CHECKS.map((id) => ({ id, state: state[id] }));
}

/** Renewing takes a person, so the page warns early. */
const TOKEN_WARN_DAYS = 14;

export interface PaymentState extends PaymentRules {
  tokenEnds: Date | null;
  /** The first thing that stops real payments or soon will; null when nothing does. */
  problem: "connection" | "limit" | "schools" | "tokenEnded" | "tokenEnds" | null;
}
function paymentState(now = Date.now()): PaymentState {
  const r = paymentRules();
  const ends = tokenEnds();
  const left = ends ? ends.getTime() - now : Infinity;
  const problem = !r.connected ? "connection" : left <= 0 ? "tokenEnded" : r.broken ? "limit" : r.on && !r.schools.length ? "schools" : left < TOKEN_WARN_DAYS * 86_400_000 ? "tokenEnds" : null;
  return { ...r, tokenEnds: ends, problem };
}

/** For the card about real KHQR payments. Shows no secret. */
export function paymentOverview(user: UserRow | null): PaymentState {
  assertOperator(user);
  return paymentState();
}

/** Pressed by an operator: does Bakong answer this server? No money moves. */
export async function tryBakong(user: UserRow | null, request?: typeof fetch): Promise<{ result: Awaited<ReturnType<typeof askBakong>> }> {
  assertOperator(user);
  await rateLimit(`bakong-try:${user!.id}`, 10, 600);
  return { result: await askBakong(request) };
}
