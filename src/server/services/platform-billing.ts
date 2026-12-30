// The platform operator's side of TamDan subscriptions (phase 5): plans, invoices, payments received
// outside TamDan, trial extensions and complimentary use. Operators see an institution's name, plan,
// counts of active students and campuses, and its TamDan invoices. Never a student, employee or fee record.
//
// Recording a payment moves no money: it states that money arrived in the operator's own account.
import { z } from "zod";
import { many, one, systemQuery, systemTx, type Queryable } from "../db";
import { conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { audit } from "./audit";
import type { UserRow } from "./accounts";
import {
  activateInvoice,
  ENTRY_SQL,
  INVOICE_SQL,
  insertPeriod,
  lockAccount,
  logSubscription,
  makeRoom,
  PERIOD_COLUMNS,
  PLAN_COLUMNS,
  remind,
  REQUEST_COLUMNS,
  SETTINGS_COLUMNS,
  subscriptionTick,
  termsOf,
  usageOf,
  voidOpenInvoice,
  type By,
  type CustomPlanRequest,
  type EntryRow,
  type InvoiceRow,
  type PeriodRow,
  type PlanRow,
  type PlatformSettings,
  type SubscriptionEvent,
  type Usage,
} from "./subscriptions";
import { loadPlanState, type PlanState } from "../access/context";
import { addDays, isIsoDate } from "@/lib/dates";
import { parseMoney } from "@/lib/money";
import { PLAN_MODULES } from "@/lib/templates";

function assertOperator(user: UserRow | null): asserts user is UserRow {
  if (!user?.is_platform_operator) throw forbidden();
}
function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const by = (user: UserRow): By => ({ userId: user.id, operator: true });
const uuid = (id: string) => {
  if (!z.string().uuid().safeParse(id).success) throw notFound();
  return id;
};
const reasonField = z.string().trim().min(3, "v.required").max(300);
const isoDate = z.string().refine(isIsoDate, "v.date");

// ───────────── Plans and settings ─────────────

export async function allPlans(user: UserRow | null): Promise<(PlanRow & { institutions: number; institution_name: string | null })[]> {
  assertOperator(user);
  return systemQuery(
    `select ${PLAN_COLUMNS}, (select count(*)::int from institutions i cross join lateral plan_status(i.id) s where s.plan_id = plans.id and s.state <> 'read_only') as institutions,
            (select i.name from institutions i where i.id = plans.institution_id) as institution_name
       from plans order by institution_id is not null, sort, code`,
  );
}

export async function getPlan(user: UserRow | null, planId: string): Promise<PlanRow> {
  assertOperator(user);
  const [p] = await systemQuery<PlanRow>(`select ${PLAN_COLUMNS} from plans where id=$1`, [uuid(planId)]);
  if (!p) throw notFound();
  return p;
}

const limit = z
  .string()
  .trim()
  .transform((s) => (s === "" ? null : Number(s)))
  .refine((n) => n === null || (Number.isInteger(n) && n > 0 && n <= 1_000_000), "v.number");
const planSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  /** Makes a new plan a custom one. Who a plan is for never changes afterwards. */
  institutionId: z.string().uuid().nullable().optional(),
  version: z.coerce.number().int().optional(),
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "v.slug"),
  nameEn: z.string().trim().min(2, "v.required").max(60),
  nameKm: z.string().trim().max(60).default(""),
  summaryEn: z.string().trim().max(200).default(""),
  summaryKm: z.string().trim().max(200).default(""),
  studentLimit: limit,
  campusLimit: limit,
  allModules: z.boolean(),
  modules: z.array(z.string()).default([]),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "v.currency"),
  priceMonth: z.string(),
  priceYear: z.string(),
  sort: z.coerce.number().int().min(0).max(1000).default(0),
  status: z.enum(["draft", "offered", "retired"]),
});

/** Create or edit a plan. Institutions keep their agreed terms until they change plan or renew onto the new ones. */
export async function savePlan(user: UserRow | null, input: unknown): Promise<{ id: string }> {
  assertOperator(user);
  const d = parse(planSchema, input);
  const month = parseMoney(d.priceMonth, d.currency);
  const year = parseMoney(d.priceYear, d.currency);
  if (month === null) throw invalid({ priceMonth: "v.amount" });
  if (year === null) throw invalid({ priceYear: "v.amount" });
  if ((month === 0) !== (year === 0)) throw invalid({ priceYear: "platform.plan.bothFree" });
  const modules = d.allModules ? null : PLAN_MODULES.filter((m) => d.modules.includes(m));
  const values = [d.code, d.nameEn, d.nameKm, d.summaryEn, d.summaryKm, d.studentLimit, d.campusLimit, modules, d.currency, month, year, d.sort, d.status];
  return systemTx(async (tx) => {
    const clash = await one(tx, "select 1 from plans where code=$1 and id is distinct from $2::uuid", [d.code, d.id ?? null]);
    if (clash) throw invalid({ code: "v.slugTaken" });
    if (!d.id) {
      if (d.institutionId && !(await one(tx, "select 1 from institutions where id=$1", [d.institutionId]))) throw notFound();
      const p = (await one<{ id: string }>(
        tx,
        `insert into plans (code, name_en, name_km, summary_en, summary_km, student_limit, campus_limit, modules, currency, price_month_minor, price_year_minor, sort, status, institution_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
        [...values, d.institutionId ?? null],
      ))!;
      if (d.institutionId && d.status === "offered") await offerCustomPlan(tx, d.institutionId, p.id, d.nameEn, user);
      return p;
    }
    const before = await one<{ status: string }>(tx, "select status from plans where id=$1 for update", [d.id]);
    const r = await one<{ id: string; institution_id: string | null }>(
      tx,
      `update plans set code=$1, name_en=$2, name_km=$3, summary_en=$4, summary_km=$5, student_limit=$6, campus_limit=$7, modules=$8, currency=$9,
              price_month_minor=$10, price_year_minor=$11, sort=$12, status=$13, version=version+1, updated_at=now()
        where id=$14 and version=$15 returning id, institution_id`,
      [...values, d.id, d.version ?? 0],
    );
    if (!r) throw conflict("error.changedMeanwhile");
    if (r.institution_id && d.status === "offered" && before?.status !== "offered") await offerCustomPlan(tx, r.institution_id, r.id, d.nameEn, user);
    return { id: r.id };
  });
}

// ───────────── Custom plans ─────────────

/** The plan is now on the owner's page: answer their open request, if any, and tell them. */
async function offerCustomPlan(tx: Queryable, institutionId: string, planId: string, name: string, user: UserRow) {
  const a = await lockAccount(tx, institutionId);
  await tx.query("update custom_plan_requests set status='offered', plan_id=$2, closed_at=now(), closed_by=$3 where institution_id=$1 and status='open'", [institutionId, planId, user.id]);
  await logSubscription(tx, institutionId, "custom_offered", { plan: name }, by(user));
  await audit(tx, institutionId, "subscription.custom_offered", "plan", planId, { plan: name }, user.id);
  await remind(tx, a, `custom:${planId}`, "mail.subCustom");
}

export interface OperatorRequest extends CustomPlanRequest {
  institution_id: string;
  institution_name: string;
}

/** Requests waiting for an answer, oldest first. */
export async function openCustomRequests(user: UserRow | null, institutionId: string | null = null): Promise<OperatorRequest[]> {
  assertOperator(user);
  const columns = REQUEST_COLUMNS.split(", ").map((c) => `r.${c}`);
  return systemQuery<OperatorRequest>(
    `select ${columns.join(", ")}, r.institution_id, i.name as institution_name from custom_plan_requests r join institutions i on i.id=r.institution_id
      where r.status='open' and ($1::uuid is null or r.institution_id=$1) order by r.created_at`,
    [institutionId && uuid(institutionId)],
  );
}

/** What the form for a new custom plan starts from. */
export async function customPlanDraft(user: UserRow | null, institutionId: string): Promise<{ institution: { id: string; name: string }; code: string; request: OperatorRequest | null; usage: Usage }> {
  assertOperator(user);
  const [i] = await systemQuery<{ id: string; name: string; slug: string; made: number }>(
    "select id, name, slug, (select count(*)::int from plans where institution_id=i.id) as made from institutions i where id=$1",
    [uuid(institutionId)],
  );
  if (!i) throw notFound();
  return {
    institution: { id: i.id, name: i.name },
    code: `custom-${i.slug.slice(0, 28).replace(/-+$/, "")}${i.made ? `-${i.made + 1}` : ""}`,
    request: (await openCustomRequests(user, i.id))[0] ?? null,
    usage: await systemTx((tx) => usageOf(tx, i.id)),
  };
}

const declineSchema = z.object({ requestId: z.string().uuid(), reason: reasonField });

export async function declineCustomRequest(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(declineSchema, input);
  await systemTx(async (tx) => {
    const found = await one<{ institution_id: string }>(tx, "select institution_id from custom_plan_requests where id=$1", [d.requestId]);
    if (!found) throw notFound();
    const a = await lockAccount(tx, found.institution_id);
    const r = await one(tx, "update custom_plan_requests set status='declined', reply=$2, closed_at=now(), closed_by=$3 where id=$1 and status='open' returning id", [d.requestId, d.reason, user.id]);
    if (!r) throw conflict("subscription.error.requestClosed");
    await logSubscription(tx, a.institutionId, "custom_declined", { reason: d.reason }, by(user));
    await audit(tx, a.institutionId, "subscription.custom_declined", "custom_plan_request", d.requestId, {}, user.id);
    await remind(tx, a, `custom-request:${d.requestId}`, "mail.subCustom");
  });
}

export async function getPlatformSettings(user: UserRow | null): Promise<PlatformSettings> {
  assertOperator(user);
  return (await systemQuery<PlatformSettings>(`select ${SETTINGS_COLUMNS} from platform_settings`))[0];
}

const settingsSchema = z.object({
  trialDays: z.coerce.number().int("v.number").min(1, "v.number").max(365, "v.number"),
  graceDays: z.coerce.number().int("v.number").min(0, "v.number").max(90, "v.number"),
  renewalNoticeDays: z.coerce.number().int("v.number").min(1, "v.number").max(60, "v.number"),
  paymentDueDays: z.coerce.number().int("v.number").min(1, "v.number").max(90, "v.number"),
  sellerName: z.string().trim().min(2, "v.required").max(120),
  sellerDetails: z.string().trim().max(1000).default(""),
  paymentInstructions: z.string().trim().max(2000).default(""),
});

/** Trial length applies to new institutions; invoice wording to invoices issued from now on. */
export async function savePlatformSettings(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(settingsSchema, input);
  await systemQuery(
    `update platform_settings set trial_days=$1, grace_days=$2, renewal_notice_days=$3, payment_due_days=$4, seller_name=$5, seller_details=$6,
            payment_instructions=$7, updated_at=now()`,
    [d.trialDays, d.graceDays, d.renewalNoticeDays, d.paymentDueDays, d.sellerName, d.sellerDetails, d.paymentInstructions],
  );
}

// ───────────── Institutions ─────────────

export interface OperatorInstitution {
  id: string;
  name: string;
  slug: string;
  type: string;
  status: string;
  is_demo: boolean;
  members: number;
  students: number;
  kind: PlanState["kind"];
  state: PlanState["state"];
  plan_name_en: string | null;
  plan_name_km: string | null;
  ends_on: string | null;
  open_invoice_id: string | null;
  verified: boolean;
}
export const INSTITUTION_FILTERS = ["all", "trial", "paid", "free", "attention"] as const;
export type InstitutionFilter = (typeof INSTITUTION_FILTERS)[number];
const PAGE = 50;

export async function operatorInstitutionList(user: UserRow | null, opts: { q?: string; filter?: InstitutionFilter; page?: number } = {}) {
  assertOperator(user);
  const page = Math.max(1, opts.page ?? 1);
  const rows = await systemQuery<OperatorInstitution & { total: number }>(
    `select i.id, i.name, i.slug, i.type, i.status, i.is_demo,
            (select count(*)::int from memberships m where m.institution_id=i.id and m.status='active') as members,
            (select count(*)::int from student_profiles sp where sp.institution_id=i.id and sp.status='active') as students,
            s.kind, s.state, s.plan_name_en, s.plan_name_km, s.ends_on,
            (select v.id from subscription_invoices v where v.institution_id=i.id and v.status='open') as open_invoice_id,
            institution_verified_at(i.id) is not null as verified,
            count(*) over ()::int as total
       from institutions i cross join lateral plan_status(i.id) s
      where ($1 = '' or strpos(lower(i.name), lower($1)) > 0 or strpos(i.slug, lower($1)) > 0)
        and ($2 = 'all' or ($2 = 'attention' and (s.state <> 'active' or i.status <> 'active')) or ($2 = s.kind and s.state = 'active'))
      order by i.created_at desc, i.id limit ${PAGE} offset $3`,
    [opts.q?.trim() ?? "", opts.filter ?? "all", (page - 1) * PAGE],
  );
  return { rows: rows.map(({ total: _, ...r }) => r), total: rows[0]?.total ?? 0, page, pageSize: PAGE };
}

export interface OperatorAccount {
  id: string;
  name: string;
  slug: string;
  type: string;
  status: string;
  is_demo: boolean;
  created_at: Date;
  plan: PlanState;
  usage: Usage;
  renews: boolean;
  nextPlan: string | null;
  periods: PeriodRow[];
  invoices: InvoiceRow[];
  events: SubscriptionEvent[];
}

export async function operatorAccount(user: UserRow | null, institutionId: string): Promise<OperatorAccount> {
  assertOperator(user);
  uuid(institutionId);
  return systemTx(async (tx) => {
    const i = await one<{ id: string; name: string; slug: string; type: string; status: string; is_demo: boolean; created_at: Date; renews: boolean; next_plan: string | null }>(
      tx,
      `select i.id, i.name, i.slug, i.type, i.status, i.is_demo, i.created_at, coalesce(s.renews, true) as renews, p.name_en as next_plan
         from institutions i left join subscriptions s on s.institution_id=i.id left join plans p on p.id=s.next_plan_id where i.id=$1`,
      [institutionId],
    );
    if (!i) throw notFound();
    const { next_plan, ...inst } = i;
    return {
      ...inst,
      nextPlan: next_plan,
      plan: await loadPlanState(tx, institutionId),
      usage: await usageOf(tx, institutionId),
      periods: await many<PeriodRow>(tx, `select ${PERIOD_COLUMNS} from subscription_periods where institution_id=$1 order by seq desc limit 50`, [institutionId]),
      invoices: await many<InvoiceRow>(tx, `${INVOICE_SQL} where v.institution_id=$1 order by v.created_at desc limit 50`, [institutionId]),
      events: await many<SubscriptionEvent>(
        tx,
        `select e.id, e.kind, e.detail, e.by_operator, u.display_name as actor, e.created_at
           from subscription_events e left join users u on u.id=e.actor_user_id where e.institution_id=$1 order by e.created_at desc limit 50`,
        [institutionId],
      ),
    };
  });
}

const trialSchema = z.object({ institutionId: z.string().uuid(), endsOn: isoDate, reason: reasonField });

/** Give a longer trial. Also works after the trial has ended, as long as nothing newer started. */
export async function extendTrial(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(trialSchema, input);
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, d.institutionId);
    const trial = a.periods.filter((p) => p.kind === "trial").pop();
    if (!trial || a.state.periodId !== trial.id || a.periods.some((p) => p.starts_on > trial.starts_on)) throw conflict("platform.billing.noTrial");
    if (d.endsOn < a.today || d.endsOn <= trial.ends_on!) throw invalid({ endsOn: "platform.billing.laterDate" });
    if (d.endsOn > addDays(a.today, 365)) throw invalid({ endsOn: "v.date" });
    await tx.query("update subscription_periods set ends_on=$2 where id=$1", [trial.id, d.endsOn]);
    await logSubscription(tx, a.institutionId, "trial_extended", { from: trial.ends_on, to: d.endsOn, reason: d.reason }, by(user));
    await audit(tx, a.institutionId, "subscription.trial_extended", "subscription", a.institutionId, { to: d.endsOn }, user.id);
  });
}

const complimentarySchema = z.object({
  institutionId: z.string().uuid(),
  planId: z.string().uuid().nullable(),
  endsOn: isoDate.nullable(),
  reason: reasonField,
});

/** Use without charge, on a plan's limits or without any (planId null), until a date or until ended. */
export async function grantComplimentary(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(complimentarySchema, input);
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, d.institutionId);
    if (a.state.state === "active" && a.state.kind === "paid") throw conflict("platform.billing.paidRunning");
    if (d.endsOn && d.endsOn < a.today) throw invalid({ endsOn: "v.date" });
    const plan = d.planId ? await one<PlanRow>(tx, `select ${PLAN_COLUMNS} from plans where id=$1 and (institution_id is null or institution_id=$2)`, [d.planId, a.institutionId]) : null;
    if (d.planId && !plan) throw invalid({ planId: "v.required" });
    if (a.openInvoice) await voidOpenInvoice(tx, a.openInvoice, "complimentary", by(user));
    const replaced = await makeRoom(tx, a, a.today);
    await insertPeriod(tx, a.institutionId, { kind: "complimentary", startsOn: a.today, endsOn: d.endsOn, terms: plan ? termsOf(plan, "month") : null, replaced, userId: user.id });
    await logSubscription(tx, a.institutionId, "complimentary_started", { plan: plan?.name_en ?? null, endsOn: d.endsOn, reason: d.reason }, by(user));
    await audit(tx, a.institutionId, "subscription.complimentary_started", "subscription", a.institutionId, { endsOn: d.endsOn }, user.id);
  });
}

/** End complimentary use from tomorrow, or on a chosen later day. Grace days follow, like any other end. */
export async function endComplimentary(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(trialSchema, input);
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, d.institutionId);
    const p = a.periods.find((x) => x.id === a.state.periodId);
    if (!p || p.kind !== "complimentary" || a.state.state !== "active") throw conflict("platform.billing.noComplimentary");
    if (d.endsOn < a.today || d.endsOn > addDays(a.today, 3650)) throw invalid({ endsOn: "v.date" });
    await tx.query("update subscription_periods set ends_on=$2 where id=$1", [p.id, d.endsOn]);
    await logSubscription(tx, a.institutionId, "complimentary_ended", { endsOn: d.endsOn, reason: d.reason }, by(user));
    await audit(tx, a.institutionId, "subscription.complimentary_ended", "subscription", a.institutionId, { endsOn: d.endsOn }, user.id);
  });
}

/** Move a paid institution to its plan's present price and limits when it next renews. The owner sees it in advance. */
export async function renewOnCurrentTerms(user: UserRow | null, institutionId: string) {
  assertOperator(user);
  uuid(institutionId);
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, institutionId);
    const p = a.periods.find((x) => x.id === a.state.periodId);
    if (p?.kind !== "paid" || !a.renews) throw conflict("platform.billing.noRenewal");
    // The institution has been told the old price: changing it now would be a surprise.
    if (a.openInvoice || a.periods.some((x) => x.starts_on > a.today)) throw conflict("platform.billing.renewalIssued");
    if (a.nextPlanId) throw conflict("platform.billing.changeScheduled");
    const plan = await one<PlanRow>(tx, `select ${PLAN_COLUMNS} from plans where id=$1`, [p.plan_id]);
    if (!plan || plan.status === "retired") throw conflict("platform.billing.planRetired");
    await tx.query("update subscriptions set next_plan_id=$2, next_interval=$3, updated_at=now() where institution_id=$1", [institutionId, plan.id, p.billing_interval]);
    await logSubscription(tx, institutionId, "terms_updated", { plan: plan.name_en }, by(user));
    await audit(tx, institutionId, "subscription.terms_updated", "subscription", institutionId, { plan: plan.code }, user.id);
  });
}

// ───────────── Invoices ─────────────

export const INVOICE_FILTERS = ["open", "overdue", "paid", "void", "all"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];

export async function operatorInvoices(user: UserRow | null, opts: { filter?: InvoiceFilter; q?: string; page?: number } = {}) {
  assertOperator(user);
  const page = Math.max(1, opts.page ?? 1);
  const rows = await systemQuery<InvoiceRow & { total: number; overdue: boolean }>(
    `select x.*, count(*) over ()::int as total from (
       select v0.*, v0.status = 'open' and v0.due_on < (now() at time zone i.timezone)::date as overdue
         from (${INVOICE_SQL}) v0 join institutions i on i.id = v0.institution_id) x
      where ($1 = 'all' or ($1 = 'overdue' and x.overdue) or x.status = $1)
        and ($2 = '' or strpos(lower(x.billed_to), lower($2)) > 0 or strpos(lower(x.number), lower($2)) > 0)
      order by x.number desc limit ${PAGE} offset $3`,
    [opts.filter ?? "open", opts.q?.trim() ?? "", (page - 1) * PAGE],
  );
  return { rows: rows.map(({ total: _, ...r }) => r), total: rows[0]?.total ?? 0, page, pageSize: PAGE };
}

export async function operatorInvoice(user: UserRow | null, invoiceId: string): Promise<{ invoice: InvoiceRow; entries: EntryRow[]; today: string }> {
  assertOperator(user);
  const [invoice] = await systemQuery<InvoiceRow>(`${INVOICE_SQL} where v.id=$1`, [uuid(invoiceId)]);
  if (!invoice) throw notFound();
  const [{ today }] = await systemQuery<{ today: string }>("select today from plan_status($1)", [invoice.institution_id]);
  return { invoice, entries: await systemQuery<EntryRow>(`${ENTRY_SQL} where e.invoice_id=$1 order by e.created_at`, [invoiceId]), today };
}

const entrySchema = z.object({
  invoiceId: z.string().uuid(),
  kind: z.enum(["payment", "credit"]),
  amount: z.string(),
  method: z.enum(["bank_transfer", "cash", "other"]).optional(),
  reference: z.string().trim().max(120).default(""),
  receivedOn: isoDate.optional(),
  reason: z.string().trim().max(300).default(""),
  requestKey: z.string().min(8).max(100),
});

/**
 * Record money received outside TamDan, or a credit that lowers what is owed. When nothing is left to
 * pay, the period the invoice covers starts. Repeating a request returns the first result.
 */
export async function recordEntry(user: UserRow | null, input: unknown): Promise<{ settled: boolean; startsOn: string | null }> {
  assertOperator(user);
  const d = parse(entrySchema, input);
  if (d.kind === "payment" && !d.method) throw invalid({ method: "v.required" });
  if (d.kind === "payment" && !d.receivedOn) throw invalid({ receivedOn: "v.required" });
  if (d.kind === "credit" && d.reason.length < 3) throw invalid({ reason: "v.required" });
  return systemTx(async (tx) => {
    const found = await one<{ institution_id: string }>(tx, "select institution_id from subscription_invoices where id=$1", [d.invoiceId]);
    if (!found) throw notFound();
    const a = await lockAccount(tx, found.institution_id);
    const inv = (await one<InvoiceRow>(tx, `${INVOICE_SQL} where v.id=$1`, [d.invoiceId]))!;
    const amount = parseMoney(d.amount, inv.currency);
    const prior = await one<{ invoice_id: string; kind: string; amount_minor: number }>(tx, "select invoice_id, kind, amount_minor from subscription_entries where institution_id=$1 and request_key=$2", [a.institutionId, d.requestKey]);
    if (prior) {
      if (prior.invoice_id !== inv.id || prior.kind !== d.kind || prior.amount_minor !== amount) throw conflict("error.changedMeanwhile");
      return { settled: inv.status === "paid", startsOn: null };
    }
    if (inv.status !== "open") throw conflict("platform.billing.notOpen");
    const left = inv.amount_minor - inv.settled_minor;
    if (amount === null || amount <= 0) throw invalid({ amount: "v.amount" });
    if (amount > left) throw invalid({ amount: "platform.billing.tooMuch" });
    if (d.receivedOn && d.receivedOn > a.today) throw invalid({ receivedOn: "platform.billing.futureDate" });
    await tx.query(
      `insert into subscription_entries (institution_id, invoice_id, kind, amount_minor, currency, method, reference, received_on, reason, request_key, recorded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        a.institutionId,
        inv.id,
        d.kind,
        amount,
        inv.currency,
        d.kind === "payment" ? d.method : null,
        d.reference || null,
        d.kind === "payment" ? d.receivedOn : null,
        d.reason || null,
        d.requestKey,
        user.id,
      ],
    );
    await logSubscription(tx, a.institutionId, `${d.kind}_recorded`, { number: inv.number, amountMinor: amount, currency: inv.currency }, by(user));
    await audit(tx, a.institutionId, `subscription.${d.kind}_recorded`, "subscription_invoice", inv.id, { number: inv.number, amountMinor: amount }, user.id);
    if (amount < left) return { settled: false, startsOn: null };
    const p = await activateInvoice(tx, a, inv, by(user));
    return { settled: true, startsOn: p.startsOn };
  });
}

const reverseSchema = z.object({ entryId: z.string().uuid(), reason: reasonField });

/**
 * Undo a recorded payment or credit with a linked entry, for example when a transfer bounced. If the
 * invoice had been settled it is open again and the period it paid for is withdrawn.
 */
export async function reverseEntry(user: UserRow | null, input: unknown): Promise<{ reopened: boolean }> {
  assertOperator(user);
  const d = parse(reverseSchema, input);
  return systemTx(async (tx) => {
    const e = await one<{ institution_id: string; invoice_id: string; kind: string; amount_minor: number; currency: string }>(tx, "select institution_id, invoice_id, kind, amount_minor, currency from subscription_entries where id=$1", [d.entryId]);
    if (!e || e.kind === "reversal") throw notFound();
    const a = await lockAccount(tx, e.institution_id);
    if (await one(tx, "select 1 from subscription_entries where reverses_id=$1", [d.entryId])) throw conflict("platform.billing.alreadyReversed");
    const inv = (await one<InvoiceRow>(tx, `${INVOICE_SQL} where v.id=$1`, [e.invoice_id]))!;
    if (inv.status === "void") throw conflict("platform.billing.notOpen");
    const reopened = inv.status === "paid";
    if (reopened) {
      const period = a.periods.find((p) => p.invoice_id === inv.id);
      const later = a.periods.some((p) => p.kind === "paid" && p.invoice_id !== inv.id && period && p.starts_on > period.starts_on);
      if (later) throw conflict("platform.billing.laterPeriod");
      if (a.openInvoice) await voidOpenInvoice(tx, a.openInvoice, "payment_reversed", by(user));
      if (period) {
        await tx.query("update subscription_periods set revoked_at=now() where id=$1", [period.id]);
        if (period.replaced_period_id) await tx.query("update subscription_periods set ends_on=null where id=$1", [period.replaced_period_id]);
      }
      await tx.query("update subscription_invoices set status='open', settled_at=null where id=$1", [inv.id]);
    }
    await tx.query(
      `insert into subscription_entries (institution_id, invoice_id, kind, amount_minor, currency, reason, reverses_id, request_key, recorded_by)
       values ($1,$2,'reversal',$3,$4,$5,$6,$7,$8)`,
      [a.institutionId, inv.id, e.amount_minor, e.currency, d.reason, d.entryId, `reverse-${d.entryId}`, user.id],
    );
    await logSubscription(tx, a.institutionId, "entry_reversed", { number: inv.number, amountMinor: e.amount_minor, currency: e.currency, reason: d.reason }, by(user));
    await audit(tx, a.institutionId, "subscription.entry_reversed", "subscription_invoice", inv.id, { number: inv.number, amountMinor: e.amount_minor }, user.id);
    return { reopened };
  });
}

const voidSchema = z.object({ invoiceId: z.string().uuid(), reason: reasonField });

export async function voidInvoice(user: UserRow | null, input: unknown) {
  assertOperator(user);
  const d = parse(voidSchema, input);
  const [found] = await systemQuery<{ institution_id: string }>("select institution_id from subscription_invoices where id=$1", [d.invoiceId]);
  if (!found) throw notFound();
  await systemTx(async (tx) => {
    const a = await lockAccount(tx, found.institution_id);
    if (a.openInvoice?.id !== d.invoiceId) throw conflict("platform.billing.notOpen");
    await voidOpenInvoice(tx, a.openInvoice, d.reason, by(user));
    // Without this the next run would issue the same renewal again.
    if (a.openInvoice.purpose === "renewal") await tx.query("update subscriptions set renews=false, next_plan_id=null, next_interval=null, updated_at=now() where institution_id=$1", [a.institutionId]);
    await audit(tx, a.institutionId, "subscription.invoice_voided", "subscription_invoice", d.invoiceId, { number: a.openInvoice.number }, user.id);
  });
}

/** Run today's renewals and reminders for one institution now instead of waiting for the hourly run. */
export async function refreshInstitution(user: UserRow | null, institutionId: string) {
  assertOperator(user);
  await subscriptionTick(uuid(institutionId));
}
