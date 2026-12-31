// What an institution pays TamDan (phase 5): trial, plan, renewal and TamDan's own invoices.
// Completely separate from what learners pay the institution (fees.ts, payments.ts).
//
// Rules:
//  - Use is a chain of dated periods (subscription_periods). The database decides from them, on every
//    transaction, whether the workspace is active, in its grace days or read-only.
//  - Terms are copied into each period and invoice, so editing a plan never changes an agreement.
//  - Nothing here deletes or hides records. A smaller plan makes modules view-and-export only.
//  - No money moves: the institution pays outside TamDan and the operator records it
//    (platform-billing.ts). At most one invoice is open per institution.
//
// Workspace code can only read these tables; the functions below check the caller first and then
// write on the privileged connection.
import { z } from "zod";
import { many, one, systemQuery, systemTx, type Queryable } from "../db";
import { AppError, conflict, invalid, notFound, zodFields } from "../errors";
import { assertCan, ctxTx, loadPlanState, type PlanState, type WorkspaceCtx } from "../access/context";
import { appUrl } from "../auth/mail";
import { audit } from "./audit";
import { addDays, daysBetween } from "@/lib/dates";
import { INTERVALS, periodEnd, upgradeCharge, type BillingInterval } from "@/lib/billing";
import { PLAN_MODULES, planIncludes, type ModuleKey } from "@/lib/templates";

export interface PlanRow {
  id: string;
  code: string;
  name_en: string;
  name_km: string;
  summary_en: string;
  summary_km: string;
  student_limit: number | null;
  campus_limit: number | null;
  modules: string[] | null;
  currency: string;
  price_month_minor: number;
  price_year_minor: number;
  sort: number;
  status: "draft" | "offered" | "retired";
  version: number;
  /** Set on a custom plan: only this institution can see and choose it. */
  institution_id: string | null;
}
export const PLAN_COLUMNS =
  "id, code, name_en, name_km, summary_en, summary_km, student_limit, campus_limit, modules, currency, price_month_minor, price_year_minor, sort, status, version, institution_id";

export interface PlatformSettings {
  trial_days: number;
  grace_days: number;
  renewal_notice_days: number;
  payment_due_days: number;
  seller_name: string;
  seller_details: string;
  payment_instructions: string;
}
export const SETTINGS_COLUMNS = "trial_days, grace_days, renewal_notice_days, payment_due_days, seller_name, seller_details, payment_instructions";

/** The agreed terms, as copied into periods and invoices. */
export interface Terms {
  planId: string;
  nameEn: string;
  nameKm: string;
  interval: BillingInterval;
  priceMinor: number;
  currency: string;
  modules: string[] | null;
  studentLimit: number | null;
  campusLimit: number | null;
}

export interface PeriodRow {
  id: string;
  kind: "trial" | "paid" | "free" | "complimentary";
  plan_id: string | null;
  plan_name_en: string | null;
  plan_name_km: string | null;
  billing_interval: BillingInterval | null;
  price_minor: number;
  currency: string;
  modules: string[] | null;
  student_limit: number | null;
  campus_limit: number | null;
  starts_on: string;
  ends_on: string | null;
  invoice_id: string | null;
  replaced_period_id: string | null;
  revoked_at: Date | null;
}
export const PERIOD_COLUMNS =
  "id, kind, plan_id, plan_name_en, plan_name_km, billing_interval, price_minor, currency, modules, student_limit, campus_limit, starts_on, ends_on, invoice_id, replaced_period_id, revoked_at";

export interface InvoiceRow {
  id: string;
  institution_id: string;
  number: string;
  purpose: "start" | "upgrade" | "renewal";
  plan_id: string;
  plan_name_en: string;
  plan_name_km: string;
  billing_interval: BillingInterval;
  price_minor: number;
  modules: string[] | null;
  student_limit: number | null;
  campus_limit: number | null;
  amount_minor: number;
  currency: string;
  period_start: string | null;
  period_end: string | null;
  prorated_days: number | null;
  prorated_of: number | null;
  issued_on: string;
  due_on: string;
  billed_to: string;
  seller_name: string;
  seller_details: string;
  payment_instructions: string;
  status: "open" | "paid" | "void";
  settled_at: Date | null;
  void_reason: string | null;
  /** Payments and credits minus reversals. */
  settled_minor: number;
}
export const INVOICE_SQL = `
  select v.id, v.institution_id, v.number, v.purpose, v.plan_id, v.plan_name_en, v.plan_name_km, v.billing_interval, v.price_minor, v.modules,
         v.student_limit, v.campus_limit, v.amount_minor, v.currency, v.period_start, v.period_end, v.prorated_days, v.prorated_of, v.issued_on,
         v.due_on, v.billed_to, v.seller_name, v.seller_details, v.payment_instructions, v.status, v.settled_at, v.void_reason,
         coalesce((select sum(case when e.kind = 'reversal' then -e.amount_minor else e.amount_minor end)
                     from subscription_entries e where e.invoice_id = v.id), 0)::bigint as settled_minor
    from subscription_invoices v`;

export interface EntryRow {
  id: string;
  kind: "payment" | "credit" | "reversal";
  amount_minor: number;
  currency: string;
  method: string | null;
  reference: string | null;
  received_on: string | null;
  reason: string | null;
  reverses_id: string | null;
  reversed: boolean;
  created_at: Date;
}
export const ENTRY_SQL = `
  select e.id, e.kind, e.amount_minor, e.currency, e.method, e.reference, e.received_on, e.reason, e.reverses_id, e.created_at,
         exists (select 1 from subscription_entries r where r.reverses_id = e.id) as reversed
    from subscription_entries e`;

export function termsOf(p: PlanRow, interval: BillingInterval): Terms {
  return {
    planId: p.id,
    nameEn: p.name_en,
    nameKm: p.name_km,
    interval,
    priceMinor: interval === "month" ? p.price_month_minor : p.price_year_minor,
    currency: p.currency,
    modules: p.modules,
    studentLimit: p.student_limit,
    campusLimit: p.campus_limit,
  };
}

// ───────────── Shared engine (privileged transactions only) ─────────────

export interface By {
  userId: string | null;
  operator: boolean;
}
const AUTOMATIC: By = { userId: null, operator: false };

export interface Account {
  institutionId: string;
  name: string;
  slug: string;
  today: string;
  renews: boolean;
  nextPlanId: string | null;
  nextInterval: BillingInterval | null;
  settings: PlatformSettings;
  state: PlanState;
  /** Not revoked, oldest first. */
  periods: PeriodRow[];
  openInvoice: InvoiceRow | null;
}

/** Everything about one institution's subscription. Locks it, so changes happen one at a time. */
export async function lockAccount(tx: Queryable, institutionId: string): Promise<Account> {
  const i = await one<{ name: string; slug: string }>(tx, "select name, slug from institutions where id=$1", [institutionId]);
  if (!i) throw notFound();
  await tx.query("insert into subscriptions (institution_id) values ($1) on conflict do nothing", [institutionId]);
  const s = (await one<{ renews: boolean; next_plan_id: string | null; next_interval: BillingInterval | null }>(
    tx,
    "select renews, next_plan_id, next_interval from subscriptions where institution_id=$1 for update",
    [institutionId],
  ))!;
  const state = await loadPlanState(tx, institutionId);
  return {
    institutionId,
    name: i.name,
    slug: i.slug,
    today: state.today,
    renews: s.renews,
    nextPlanId: s.next_plan_id,
    nextInterval: s.next_interval,
    settings: (await one<PlatformSettings>(tx, `select ${SETTINGS_COLUMNS} from platform_settings`))!,
    state,
    periods: await many<PeriodRow>(tx, `select ${PERIOD_COLUMNS} from subscription_periods where institution_id=$1 and revoked_at is null order by starts_on, seq`, [institutionId]),
    openInvoice: await one<InvoiceRow>(tx, `${INVOICE_SQL} where v.institution_id=$1 and v.status='open'`, [institutionId]),
  };
}

/** Write history. Returns false when dedupeKey was already used. */
export async function logSubscription(tx: Queryable, institutionId: string, kind: string, detail: Record<string, unknown>, by: By, dedupeKey: string | null = null): Promise<boolean> {
  const r = await one(
    tx,
    `insert into subscription_events (institution_id, kind, detail, dedupe_key, by_operator, actor_user_id) values ($1,$2,$3,$4,$5,$6)
     on conflict (institution_id, dedupe_key) do nothing returning id`,
    [institutionId, kind, JSON.stringify(detail), dedupeKey, by.operator, by.userId],
  );
  return !!r;
}

/** The paid period that ends last; after an upgrade, the upgraded one. */
function lastPaid(a: Account): PeriodRow | null {
  let best: PeriodRow | null = null;
  for (const p of a.periods) if (p.kind === "paid" && (!best || p.ends_on! >= best.ends_on!)) best = p;
  return best;
}

/** The period in force today, or null in the grace days and after. */
export function currentPeriod(a: Account): PeriodRow | null {
  return a.state.state === "active" ? (a.periods.find((p) => p.id === a.state.periodId) ?? null) : null;
}

/** First day of a newly chosen plan. A running trial and the grace days after a paid period count. */
function startFor(a: Account): string {
  if (a.state.state === "active" && a.state.kind === "trial") return addDays(a.state.endsOn!, 1);
  if (a.state.state === "grace" && a.state.kind === "paid") return addDays(a.state.endsOn!, 1);
  return a.today;
}

/** Close or drop the open-ended periods (free, complimentary) that would overlap from `start`. */
export async function makeRoom(tx: Queryable, a: Account, start: string): Promise<string | null> {
  let closed: string | null = null;
  for (const p of a.periods) {
    if (p.ends_on !== null) continue;
    if (p.starts_on < start) {
      await tx.query("update subscription_periods set ends_on=$2 where id=$1", [p.id, addDays(start, -1)]);
      closed = p.id;
    } else await tx.query("update subscription_periods set revoked_at=now() where id=$1", [p.id]);
  }
  return closed;
}

export async function insertPeriod(
  tx: Queryable,
  institutionId: string,
  p: { kind: PeriodRow["kind"]; startsOn: string; endsOn: string | null; terms?: Terms | null; invoiceId?: string | null; replaced?: string | null; userId?: string | null },
) {
  const t = p.terms;
  await tx.query(
    `insert into subscription_periods (institution_id, kind, plan_id, plan_name_en, plan_name_km, billing_interval, price_minor, currency, modules, student_limit,
                                       campus_limit, starts_on, ends_on, invoice_id, replaced_period_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      institutionId,
      p.kind,
      t?.planId ?? null,
      t?.nameEn ?? null,
      t?.nameKm ?? null,
      p.kind === "paid" ? t!.interval : null,
      p.kind === "paid" ? t!.priceMinor : 0,
      t?.currency ?? "USD",
      t?.modules ?? null,
      t?.studentLimit ?? null,
      t?.campusLimit ?? null,
      p.startsOn,
      p.endsOn,
      p.invoiceId ?? null,
      p.replaced ?? null,
      p.userId ?? null,
    ],
  );
}

/** Called once, when the institution is created. */
export async function startTrial(tx: Queryable, institutionId: string) {
  await tx.query("insert into subscriptions (institution_id) values ($1) on conflict do nothing", [institutionId]);
  await tx.query(
    `insert into subscription_periods (institution_id, kind, starts_on, ends_on)
     select i.id, 'trial', (now() at time zone i.timezone)::date, (now() at time zone i.timezone)::date + s.trial_days - 1
       from institutions i cross join platform_settings s where i.id=$1`,
    [institutionId],
  );
}

interface NewInvoice {
  purpose: InvoiceRow["purpose"];
  terms: Terms;
  amountMinor: number;
  periodStart: string | null;
  periodEnd: string | null;
  dueOn: string;
  proration?: { days: number; of: number } | null;
  requestKey?: string | null;
}

async function issueInvoice(tx: Queryable, a: Account, d: NewInvoice, by: By): Promise<{ id: string; number: string }> {
  const n = await one<{ n: number }>(tx, "update platform_settings set next_invoice_number = next_invoice_number + 1 returning next_invoice_number - 1 as n");
  const number = `TD-${String(n!.n).padStart(6, "0")}`;
  const t = d.terms;
  const r = await one<{ id: string }>(
    tx,
    `insert into subscription_invoices (institution_id, number, purpose, plan_id, plan_name_en, plan_name_km, billing_interval, price_minor, modules, student_limit,
        campus_limit, amount_minor, currency, period_start, period_end, prorated_days, prorated_of, issued_on, due_on, billed_to, seller_name, seller_details,
        payment_instructions, request_key, issued_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25) returning id`,
    [
      a.institutionId,
      number,
      d.purpose,
      t.planId,
      t.nameEn,
      t.nameKm,
      t.interval,
      t.priceMinor,
      t.modules,
      t.studentLimit,
      t.campusLimit,
      d.amountMinor,
      t.currency,
      d.periodStart,
      d.periodEnd,
      d.proration?.days ?? null,
      d.proration?.of ?? null,
      a.today,
      d.dueOn,
      a.name,
      a.settings.seller_name,
      a.settings.seller_details,
      a.settings.payment_instructions,
      d.requestKey ?? null,
      by.userId,
    ],
  );
  await logSubscription(tx, a.institutionId, "invoice_issued", { number, purpose: d.purpose }, by);
  return { id: r!.id, number };
}

/** Void an invoice nobody has paid anything on. Money already recorded is never silently dropped. */
export async function voidOpenInvoice(tx: Queryable, inv: InvoiceRow, reason: string, by: By) {
  if (inv.settled_minor !== 0) throw conflict("subscription.error.partlyPaid");
  await tx.query("update subscription_invoices set status='void', void_reason=$2, voided_at=now() where id=$1", [inv.id, reason]);
  await logSubscription(tx, inv.institution_id, "invoice_voided", { number: inv.number, reason }, by);
}

const invoiceTerms = (v: InvoiceRow): Terms => ({
  planId: v.plan_id,
  nameEn: v.plan_name_en,
  nameKm: v.plan_name_km,
  interval: v.billing_interval,
  priceMinor: v.price_minor,
  currency: v.currency,
  modules: v.modules,
  studentLimit: v.student_limit,
  campusLimit: v.campus_limit,
});

/** The invoice is fully settled: start the period it pays for. */
export async function activateInvoice(tx: Queryable, a: Account, inv: InvoiceRow, by: By): Promise<{ startsOn: string; endsOn: string }> {
  let start: string;
  let end: string;
  if (inv.purpose === "upgrade") {
    if (a.today > inv.period_end!) throw conflict("subscription.error.upgradeEnded");
    start = a.today;
    end = inv.period_end!;
  } else {
    // A renewal paid during the grace days continues without a gap; paid later, it starts today.
    const inTime = inv.purpose === "renewal" && a.today < addDays(inv.period_start!, a.settings.grace_days);
    start = inTime ? inv.period_start! : inv.purpose === "renewal" ? a.today : startFor(a);
    end = periodEnd(start, inv.billing_interval);
  }
  const replaced = await makeRoom(tx, a, start);
  await insertPeriod(tx, a.institutionId, { kind: "paid", startsOn: start, endsOn: end, terms: invoiceTerms(inv), invoiceId: inv.id, replaced, userId: by.userId });
  await tx.query("update subscription_invoices set status='paid', settled_at=now() where id=$1", [inv.id]);
  // The chosen or scheduled plan is now agreed; from here it renews on its own terms.
  if (inv.purpose !== "upgrade") await tx.query("update subscriptions set renews=true, next_plan_id=null, next_interval=null, updated_at=now() where institution_id=$1", [a.institutionId]);
  await logSubscription(tx, a.institutionId, "period_started", { number: inv.number, plan: inv.plan_name_en, startsOn: start, endsOn: end }, by);
  return { startsOn: start, endsOn: end };
}

// ───────────── Automatic work: renewal invoices and reminders ─────────────

const FIRST_TRIAL_REMINDER_DAYS = 7;
const LAST_CALL_DAYS = 3;

/** Email every owner once per key. */
export async function remind(tx: Queryable, a: Account, key: string, mail: string) {
  if (await logSubscription(tx, a.institutionId, "reminder", { mail }, AUTOMATIC, key)) await mailOwners(tx, a.institutionId, mail, "subscription");
}

/** Email every active owner. `page` is the page of their workspace the link opens. */
export async function mailOwners(tx: Queryable, institutionId: string, mail: string, page: string) {
  const { slug } = (await one<{ slug: string }>(tx, "select slug from institutions where id=$1", [institutionId]))!;
  const owners = await many<{ email: string }>(
    tx,
    `select distinct lower(u.email) as email from role_grants g join memberships m on m.id=g.membership_id join users u on u.id=m.user_id
      where g.institution_id=$1 and g.role='owner' and g.revoked_at is null and m.status='active' and u.email_verified_at is not null`,
    [institutionId],
  );
  // SIMULATED MAIL, like src/server/auth/mail.ts: it reaches only the local test inbox.
  for (const o of owners)
    await tx.query("insert into dev_outbox (to_email, subject, body, link) values ($1,$2,$3,$4)", [o.email, `${mail}.subject`, `${mail}.body`, appUrl(`/w/${slug}/${page}`)]);
}

/** Issue a due renewal and send due reminders. Safe to repeat; never starts anything unpaid. */
export async function subscriptionTick(institutionId: string): Promise<void> {
  await systemTx(async (tx) => {
    let a = await lockAccount(tx, institutionId);
    if (a.openInvoice?.purpose === "upgrade" && a.today > a.openInvoice.due_on && a.openInvoice.settled_minor === 0) {
      await voidOpenInvoice(tx, a.openInvoice, "not_paid_in_time", AUTOMATIC);
      a = await lockAccount(tx, institutionId);
    }
    const paid = lastPaid(a);
    const followed = !!paid && a.periods.some((p) => p.ends_on === null || p.starts_on > paid.ends_on!);
    const inWindow = !!paid && a.today >= addDays(paid.ends_on!, -a.settings.renewal_notice_days) && a.today <= addDays(paid.ends_on!, a.settings.grace_days);
    if (paid && !followed && inWindow && a.renews && !a.openInvoice) {
      const start = addDays(paid.ends_on!, 1);
      const plan = a.nextPlanId ? await one<PlanRow>(tx, `select ${PLAN_COLUMNS} from plans where id=$1`, [a.nextPlanId]) : null;
      const terms: Terms = plan
        ? termsOf(plan, a.nextInterval!)
        : {
            planId: paid.plan_id!,
            nameEn: paid.plan_name_en!,
            nameKm: paid.plan_name_km ?? "",
            interval: paid.billing_interval!,
            priceMinor: paid.price_minor,
            currency: paid.currency,
            modules: paid.modules,
            studentLimit: paid.student_limit,
            campusLimit: paid.campus_limit,
          };
      if (terms.priceMinor === 0) {
        await insertPeriod(tx, institutionId, { kind: "free", startsOn: start, endsOn: null, terms });
        await tx.query("update subscriptions set next_plan_id=null, next_interval=null, updated_at=now() where institution_id=$1", [institutionId]);
        await logSubscription(tx, institutionId, "free_scheduled", { plan: terms.nameEn, startsOn: start }, AUTOMATIC);
      } else {
        const inv = await issueInvoice(tx, a, { purpose: "renewal", terms, amountMinor: terms.priceMinor, periodStart: start, periodEnd: periodEnd(start, terms.interval), dueOn: start }, AUTOMATIC);
        await remind(tx, a, `invoice:${inv.number}`, "mail.subInvoice");
      }
      a = await lockAccount(tx, institutionId);
    }
    // Reminders follow the period that decides today's state, unless something already comes after it.
    const s = a.state;
    if (s.endsOn && !a.periods.some((p) => p.starts_on > s.endsOn!)) {
      const left = daysBetween(s.today, s.endsOn);
      const base = `${s.kind}:${s.endsOn}`;
      if (s.state === "active" && s.kind === "trial" && left <= FIRST_TRIAL_REMINDER_DAYS) await remind(tx, a, `${base}:${left <= 1 ? "1" : "7"}`, "mail.trialEnding");
      if (s.state === "grace") await remind(tx, a, `${base}:${daysBetween(s.today, s.readOnlyFrom!) <= LAST_CALL_DAYS ? "last" : "grace"}`, "mail.subGrace");
      if (s.state === "read_only") await remind(tx, a, `${base}:readonly`, "mail.subReadOnly");
    }
  });
}

/** All institutions, one short transaction each, so one failure doesn't stop the others. */
export async function runSubscriptionTicks(): Promise<{ done: number; failed: number }> {
  let done = 0;
  let failed = 0;
  for (const i of await systemQuery<{ id: string }>("select id from institutions where status='active' order by id")) {
    try {
      await subscriptionTick(i.id);
      done++;
    } catch (e) {
      failed++;
      console.error("[subscriptions] tick failed:", (e as Error)?.name);
    }
  }
  return { done, failed };
}

// ───────────── The owner's side ─────────────

/** What everyone can choose, for the public pricing page. Never a custom plan. */
export async function offeredPlans(): Promise<PlanRow[]> {
  return systemQuery<PlanRow>(`select ${PLAN_COLUMNS} from plans where status='offered' and institution_id is null order by sort, price_month_minor`);
}

/** What this institution can choose: its own custom plans first, then the public ones. */
export async function plansFor(ctx: WorkspaceCtx): Promise<PlanRow[]> {
  assertCan(ctx, "subscription.manage");
  return systemQuery<PlanRow>(
    `select ${PLAN_COLUMNS} from plans where status='offered' and (institution_id is null or institution_id=$1)
      order by institution_id is null, sort, price_month_minor`,
    [ctx.institution.id],
  );
}

/** Trial and grace lengths for the public pricing page. */
export async function publicTerms(): Promise<{ trialDays: number; graceDays: number }> {
  const [s] = await systemQuery<{ trial_days: number; grace_days: number }>("select trial_days, grace_days from platform_settings");
  return { trialDays: s.trial_days, graceDays: s.grace_days };
}

/** Who runs this site, as the operator entered it for invoices. The details are empty until then. */
export async function operatorContact(): Promise<{ name: string; details: string }> {
  const [s] = await systemQuery<{ name: string; details: string }>("select seller_name as name, seller_details as details from platform_settings");
  return { name: s.name, details: s.details.trim() };
}

export interface Usage {
  students: number;
  campuses: number;
}
export async function usageOf(tx: Queryable, institutionId: string): Promise<Usage> {
  return (await one<Usage>(
    tx,
    `select (select count(*)::int from student_profiles where institution_id=$1 and status='active') as students,
            (select count(*)::int from campuses where institution_id=$1 and archived_at is null) as campuses`,
    [institutionId],
  ))!;
}

export interface SubscriptionEvent {
  id: string;
  kind: string;
  detail: Record<string, unknown>;
  by_operator: boolean;
  actor: string | null;
  created_at: Date;
}
export interface SubscriptionOverview {
  plan: PlanState;
  usage: Usage;
  renews: boolean;
  next: { planId: string; nameEn: string; nameKm: string; interval: BillingInterval } | null;
  /** Periods that begin after today. */
  upcoming: PeriodRow[];
  currentPeriod: PeriodRow | null;
  openInvoice: InvoiceRow | null;
  invoices: InvoiceRow[];
  events: SubscriptionEvent[];
  settings: PlatformSettings;
  /** The newest request for a custom plan, unless it was withdrawn. */
  customRequest: CustomPlanRequest | null;
}

export interface CustomPlanRequest {
  id: string;
  students: number;
  campuses: number;
  billing_interval: BillingInterval;
  note: string;
  status: "open" | "offered" | "declined" | "withdrawn";
  plan_id: string | null;
  reply: string | null;
  created_at: Date;
}
export const REQUEST_COLUMNS = "id, students, campuses, billing_interval, note, status, plan_id, reply, created_at";

export async function subscriptionOverview(ctx: WorkspaceCtx): Promise<SubscriptionOverview> {
  assertCan(ctx, "subscription.manage");
  return ctxTx(ctx, async (tx) => {
    const sub = await one<{ renews: boolean; next_plan_id: string | null; next_interval: BillingInterval | null; name_en: string | null; name_km: string | null }>(
      tx,
      "select s.renews, s.next_plan_id, s.next_interval, p.name_en, p.name_km from subscriptions s left join plans p on p.id=s.next_plan_id",
    );
    const invoices = await many<InvoiceRow>(tx, `${INVOICE_SQL} order by v.created_at desc limit 100`);
    return {
      plan: ctx.plan,
      usage: await usageOf(tx, ctx.institution.id),
      renews: sub?.renews ?? true,
      next: sub?.next_plan_id ? { planId: sub.next_plan_id, nameEn: sub.name_en!, nameKm: sub.name_km ?? "", interval: sub.next_interval! } : null,
      upcoming: await many<PeriodRow>(tx, `select ${PERIOD_COLUMNS} from subscription_periods where revoked_at is null and starts_on > $1 order by starts_on, seq`, [ctx.plan.today]),
      currentPeriod: ctx.plan.periodId ? await one<PeriodRow>(tx, `select ${PERIOD_COLUMNS} from subscription_periods where id=$1`, [ctx.plan.periodId]) : null,
      openInvoice: invoices.find((v) => v.status === "open") ?? null,
      invoices,
      events: await many<SubscriptionEvent>(
        tx,
        `select e.id, e.kind, e.detail, e.by_operator, case when e.by_operator then null else u.display_name end as actor, e.created_at
           from subscription_events e left join users u on u.id=e.actor_user_id where e.kind <> 'reminder' order by e.created_at desc limit 50`,
      ),
      settings: (await one<PlatformSettings>(tx, `select ${SETTINGS_COLUMNS} from platform_settings`))!,
      customRequest: await one<CustomPlanRequest>(tx, `select ${REQUEST_COLUMNS} from custom_plan_requests where status <> 'withdrawn' order by created_at desc limit 1`),
    };
  });
}

export async function subscriptionInvoice(ctx: WorkspaceCtx, invoiceId: string): Promise<{ invoice: InvoiceRow; entries: EntryRow[] }> {
  assertCan(ctx, "subscription.manage");
  if (!z.string().uuid().safeParse(invoiceId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const invoice = await one<InvoiceRow>(tx, `${INVOICE_SQL} where v.id=$1`, [invoiceId]);
    if (!invoice) throw notFound();
    return { invoice, entries: await many<EntryRow>(tx, `${ENTRY_SQL} where e.invoice_id=$1 order by e.created_at`, [invoiceId]) };
  });
}

/**
 * current     nothing to change
 * keep        stay on the present plan: drops a scheduled change or a "don't renew"
 * free        no charge; starts on startsOn
 * invoice     an invoice now; the plan starts when payment is confirmed, but not before startsOn
 * upgrade     an invoice for the days left; starts when payment is confirmed
 * at_renewal  starts on startsOn, when the current paid period ends
 */
export type ChangeKind = "current" | "keep" | "free" | "invoice" | "upgrade" | "at_renewal";
export interface PlanChange {
  kind: ChangeKind;
  plan: PlanRow;
  interval: BillingInterval;
  startsOn: string;
  amountMinor: number;
  currency: string;
  proration: { days: number; of: number } | null;
  /** Modules switched on today that become view-and-export only. */
  viewOnly: ModuleKey[];
  usage: Usage;
  blocked: "students" | "campuses" | null;
  /** An unpaid invoice that would be cancelled. */
  replacesInvoice: string | null;
}

const changeSchema = z.object({ planId: z.string().uuid(), interval: z.enum(INTERVALS) });

async function planChange(tx: Queryable, a: Account, modulesOn: Record<string, boolean | undefined>, planId: string, interval: BillingInterval): Promise<PlanChange> {
  const plan = await one<PlanRow>(tx, `select ${PLAN_COLUMNS} from plans where id=$1 and status='offered' and (institution_id is null or institution_id=$2)`, [planId, a.institutionId]);
  if (!plan) throw notFound("subscription.error.planGone");
  const t = termsOf(plan, interval);
  const usage = await usageOf(tx, a.institutionId);
  const cur = currentPeriod(a);
  const tooMany = (n: number, limit: number | null) => limit !== null && n > limit;
  const base: Omit<PlanChange, "kind" | "startsOn"> = {
    plan,
    interval,
    currency: t.currency,
    amountMinor: 0,
    proration: null,
    viewOnly: PLAN_MODULES.filter((m) => modulesOn[m] !== false && !planIncludes(plan.modules, m)),
    usage,
    blocked: tooMany(usage.students, plan.student_limit) ? "students" : tooMany(usage.campuses, plan.campus_limit) ? "campuses" : null,
    replacesInvoice: a.openInvoice?.number ?? null,
  };
  const unchanged = { ...base, viewOnly: [], blocked: null, replacesInvoice: null };
  const freeAhead = a.periods.find((p) => p.kind === "free" && p.starts_on > a.today);

  if (cur?.kind === "paid") {
    const last = lastPaid(a)!;
    if (cur.plan_id === plan.id && cur.billing_interval === interval) {
      const changed = a.nextPlanId !== null || !a.renews || !!freeAhead;
      return changed ? { ...unchanged, kind: "keep", startsOn: a.today, replacesInvoice: base.replacesInvoice } : { ...unchanged, kind: "current", startsOn: a.today };
    }
    if (a.nextPlanId === plan.id && a.nextInterval === interval) return { ...unchanged, kind: "current", startsOn: addDays(last.ends_on!, 1) };
    const prepaid = last.starts_on > a.today; // the next period is already paid for
    if (!prepaid && t.priceMinor > cur.price_minor && cur.billing_interval === interval && cur.currency === t.currency) {
      const c = upgradeCharge(cur.price_minor, t.priceMinor, a.today, wholePeriodStart(a, cur), cur.ends_on!);
      if (c.amountMinor > 0) return { ...base, kind: "upgrade", startsOn: a.today, amountMinor: c.amountMinor, proration: { days: c.days, of: c.of } };
    }
    return { ...base, kind: "at_renewal", startsOn: addDays(last.ends_on!, 1), amountMinor: t.priceMinor };
  }
  if (t.priceMinor === 0) {
    if (!a.openInvoice && ((cur?.kind === "free" && cur.plan_id === plan.id) || freeAhead?.plan_id === plan.id)) return { ...unchanged, kind: "current", startsOn: freeAhead?.starts_on ?? a.today };
    return { ...base, kind: "free", startsOn: startFor(a) };
  }
  return { ...base, kind: "invoice", startsOn: startFor(a), amountMinor: t.priceMinor };
}

/** An upgraded period starts mid-way, but the price covers the whole original period. */
function wholePeriodStart(a: Account, cur: PeriodRow): string {
  return a.periods.reduce((min, p) => (p.kind === "paid" && p.ends_on === cur.ends_on && p.starts_on < min ? p.starts_on : min), cur.starts_on);
}

export async function previewPlanChange(ctx: WorkspaceCtx, input: unknown): Promise<PlanChange> {
  assertCan(ctx, "subscription.manage");
  const r = changeSchema.safeParse(input);
  if (!r.success) throw notFound("subscription.error.planGone");
  return systemTx(async (tx) => planChange(tx, await lockAccount(tx, ctx.institution.id), ctx.institution.modules, r.data.planId, r.data.interval));
}

const chooseSchema = changeSchema.extend({
  requestKey: z.string().min(8).max(100),
  // What the preview showed. If anything moved since (price, date), ask again instead of charging something else.
  expected: z.object({ kind: z.string(), amountMinor: z.coerce.number().int(), startsOn: z.string() }),
});

export async function choosePlan(ctx: WorkspaceCtx, input: unknown): Promise<{ kind: ChangeKind; invoiceId: string | null }> {
  assertCan(ctx, "subscription.manage");
  const r = chooseSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  const by: By = { userId: ctx.user.id, operator: false };
  const result = await systemTx(async (tx): Promise<{ kind: ChangeKind; invoiceId: string | null }> => {
    const a = await lockAccount(tx, ctx.institution.id);
    const again = await one<{ id: string; plan_id: string; billing_interval: string; purpose: string }>(
      tx,
      "select id, plan_id, billing_interval, purpose from subscription_invoices where institution_id=$1 and request_key=$2",
      [a.institutionId, d.requestKey],
    );
    if (again) {
      if (again.plan_id !== d.planId || again.billing_interval !== d.interval) throw conflict("subscription.error.changed");
      return { kind: again.purpose === "upgrade" ? "upgrade" : "invoice", invoiceId: again.id };
    }
    const c = await planChange(tx, a, ctx.institution.modules, d.planId, d.interval);
    if (c.kind === "current") return { kind: c.kind, invoiceId: null };
    if (c.kind !== d.expected.kind || c.amountMinor !== d.expected.amountMinor || c.startsOn !== d.expected.startsOn) throw conflict("subscription.error.changed");
    if (c.blocked) throw new AppError("conflict", c.blocked === "students" ? "subscription.error.tooManyStudents" : "subscription.error.tooManyCampuses");
    if (a.openInvoice) await voidOpenInvoice(tx, a.openInvoice, "replaced", by);
    // A free plan that was chosen earlier but has not started gives way to this choice.
    await tx.query("update subscription_periods set revoked_at=now() where institution_id=$1 and kind='free' and revoked_at is null and starts_on > $2", [a.institutionId, a.today]);
    a.periods = a.periods.filter((p) => !(p.kind === "free" && p.starts_on > a.today));

    const terms = termsOf(c.plan, d.interval);
    let invoiceId: string | null = null;
    if (c.kind === "free") {
      const replaced = await makeRoom(tx, a, c.startsOn);
      await insertPeriod(tx, a.institutionId, { kind: "free", startsOn: c.startsOn, endsOn: null, terms, replaced, userId: ctx.user.id });
    } else if (c.kind === "invoice" || c.kind === "upgrade") {
      const upgrade = c.kind === "upgrade";
      const due = addDays(a.today, a.settings.payment_due_days);
      const end = upgrade ? a.state.endsOn! : null;
      const inv = await issueInvoice(
        tx,
        a,
        {
          purpose: upgrade ? "upgrade" : "start",
          terms,
          amountMinor: c.amountMinor,
          periodStart: null,
          periodEnd: end,
          dueOn: end && end < due ? end : due,
          proration: c.proration,
          requestKey: d.requestKey,
        },
        by,
      );
      invoiceId = inv.id;
    }
    const scheduled = c.kind === "at_renewal";
    await tx.query("update subscriptions set renews=true, next_plan_id=$2, next_interval=$3, updated_at=now() where institution_id=$1", [
      a.institutionId,
      scheduled ? c.plan.id : null,
      scheduled ? d.interval : null,
    ]);
    await logSubscription(tx, a.institutionId, "plan_chosen", { plan: c.plan.name_en, interval: d.interval, change: c.kind, startsOn: c.startsOn }, by);
    await audit(tx, a.institutionId, "subscription.plan_chosen", "subscription", a.institutionId, { plan: c.plan.code, interval: d.interval, change: c.kind }, ctx.user.id);
    return { kind: c.kind, invoiceId };
  });
  // Inside the renewal window the changed plan needs its new renewal invoice right away.
  if (result.kind === "at_renewal" || result.kind === "keep") await subscriptionTick(ctx.institution.id);
  return result;
}

/** Stop or resume renewal of a paid plan. Use continues to the end of what was paid for. */
export async function setRenewal(ctx: WorkspaceCtx, renews: boolean) {
  assertCan(ctx, "subscription.manage");
  await systemTx(async (tx) => {
    const by: By = { userId: ctx.user.id, operator: false };
    const a = await lockAccount(tx, ctx.institution.id);
    if (currentPeriod(a)?.kind !== "paid") throw conflict("subscription.error.notPaid");
    if (a.renews === renews) return;
    if (!renews && a.openInvoice?.purpose === "renewal") await voidOpenInvoice(tx, a.openInvoice, "not_renewing", by);
    await tx.query("update subscriptions set renews=$2, next_plan_id=null, next_interval=null, updated_at=now() where institution_id=$1", [a.institutionId, renews]);
    await logSubscription(tx, a.institutionId, renews ? "renewal_on" : "renewal_off", {}, by);
    await audit(tx, a.institutionId, renews ? "subscription.renewal_on" : "subscription.renewal_off", "subscription", a.institutionId, {}, ctx.user.id);
  });
  if (renews) await subscriptionTick(ctx.institution.id);
}

/** Withdraw a request that has not been paid. A renewal is stopped with setRenewal instead. */
export async function withdrawInvoice(ctx: WorkspaceCtx, invoiceId: string) {
  assertCan(ctx, "subscription.manage");
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, ctx.institution.id);
    if (!a.openInvoice || a.openInvoice.id !== invoiceId) throw notFound();
    if (a.openInvoice.purpose === "renewal") throw conflict("subscription.error.renewalInvoice");
    await voidOpenInvoice(tx, a.openInvoice, "withdrawn", { userId: ctx.user.id, operator: false });
    await audit(tx, a.institutionId, "subscription.invoice_withdrawn", "subscription_invoice", invoiceId, { number: a.openInvoice.number }, ctx.user.id);
  });
}

const wanted = (max: number) => z.coerce.number("v.number").int("v.number").min(1, "v.number").max(max, "v.number");
const requestSchema = z.object({
  students: wanted(1_000_000),
  campuses: wanted(10_000),
  interval: z.enum(INTERVALS),
  note: z.string().trim().max(1000).default(""),
});

/** Ask TamDan for a plan of one's own. Changes nothing until the owner chooses the plan that comes back. */
export async function requestCustomPlan(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "subscription.manage");
  const r = requestSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  return systemTx(async (tx) => {
    const a = await lockAccount(tx, ctx.institution.id);
    if (await one(tx, "select 1 from custom_plan_requests where institution_id=$1 and status='open'", [a.institutionId])) throw conflict("subscription.error.requestOpen");
    const row = (await one<{ id: string }>(
      tx,
      "insert into custom_plan_requests (institution_id, students, campuses, billing_interval, note, requested_by) values ($1,$2,$3,$4,$5,$6) returning id",
      [a.institutionId, d.students, d.campuses, d.interval, d.note, ctx.user.id],
    ))!;
    await logSubscription(tx, a.institutionId, "custom_requested", { students: d.students, campuses: d.campuses }, { userId: ctx.user.id, operator: false });
    await audit(tx, a.institutionId, "subscription.custom_requested", "custom_plan_request", row.id, { students: d.students, campuses: d.campuses }, ctx.user.id);
    return row;
  });
}

export async function withdrawCustomRequest(ctx: WorkspaceCtx, requestId: string) {
  assertCan(ctx, "subscription.manage");
  if (!z.string().uuid().safeParse(requestId).success) throw notFound();
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, ctx.institution.id);
    const row = await one(
      tx,
      "update custom_plan_requests set status='withdrawn', closed_at=now(), closed_by=$3 where id=$1 and institution_id=$2 and status='open' returning id",
      [requestId, a.institutionId, ctx.user.id],
    );
    if (!row) throw notFound("subscription.error.requestClosed");
    await logSubscription(tx, a.institutionId, "custom_withdrawn", {}, { userId: ctx.user.id, operator: false });
    await audit(tx, a.institutionId, "subscription.custom_withdrawn", "custom_plan_request", requestId, {}, ctx.user.id);
  });
}
