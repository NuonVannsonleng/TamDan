// Fees, scholarships and invoices (phase 3, spec section 8).
// Amounts are integers in minor units; the arithmetic lives in src/lib/money.ts and the shared
// balance and issuing code in finance-core.ts. Issued invoices are never edited: later changes are
// linked adjustments, payments and reversals, or a void with a reason.
// Campus scope follows the learner's current campus, so an officer sees a learner's whole account
// or none of it. Fee plans, scholarships and finance settings have no campus: changing them needs
// fees.manage for the whole institution.
import { createHash } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { buildInvoiceLines, minorToDecimal, parseMoney, parsePercentBp, splitByShares, sumMinor, type AwardInput, type ChargeItem, type InvoiceLineDraft } from "@/lib/money";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import { toCsv } from "@/lib/csv";
import { audit } from "./audit";
import { noticeInvoices } from "./auto-notices";
import { likeTerm } from "./students";
import { assertOpenInvoice, billingStudent, feeAccess, financeScope, insertInvoice, invoiceBalances, lockInvoices, nextDocumentNumber, type BillingStudent, type InvoiceBalance } from "./finance-core";

/** One batch is one transaction, so it stays small enough to finish quickly. */
export const MAX_BATCH = 500;
export const MAX_INSTALLMENTS = 12;
export const MAX_ITEMS = 30;
/** Highest single amount and invoice total: keeps every sum far inside the exact integer range. */
const MAX_MINOR = 1_000_000_000_000;

const uuid = z.string().uuid();
const isUuid = (s: unknown): s is string => uuid.safeParse(s).success;
const nfc = (v: string) => v.normalize("NFC");
const reqText = (max: number) => z.string().trim().min(1, "v.required").max(max).transform(nfc);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? nfc(v) : null));
const optUuid = z
  .union([uuid, z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);
/** A real calendar day: "2026-02-31" is refused instead of becoming March. */
const isRealDate = (s: string) => isIsoDate(s) && s >= "2000-01-01" && s <= "2199-12-31" && addDays(s, 0) === s;
const day = z.string().trim().min(1, "v.required").refine(isRealDate, "v.date");
const requestKeySchema = z.string().trim().min(8).max(100);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Access ─────────────

function assertView(ctx: WorkspaceCtx) {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
}
function assertManage(ctx: WorkspaceCtx) {
  assertModule(ctx, "fees");
  assertCan(ctx, "fees.manage");
}
/** Plans, scholarships and settings apply to every campus. */
export const canManageDefinitions = (ctx: WorkspaceCtx) => can(ctx, "fees.manage") && campusScope(ctx, "fees.manage") === null;
function assertManageDefinitions(ctx: WorkspaceCtx) {
  assertManage(ctx);
  if (!canManageDefinitions(ctx)) throw forbidden("fees.error.wholeInstitutionOnly");
}

/** Billing view of a learner the caller may change fees for; "not found" outside their campus. */
async function managedStudent(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<BillingStudent> {
  if (!isUuid(personId)) throw notFound();
  const s = await billingStudent(tx, ctx, personId);
  if (!inCampusScope(ctx, "fees.manage", s.campus_id)) throw forbidden();
  return s;
}

/** Nobody gives a benefit to themselves or to a learner they are guardian of. */
async function assertNotOwnBenefit(tx: Queryable, ctx: WorkspaceCtx, personId: string) {
  const own =
    personId === ctx.personId ||
    !!(await one(tx, "select 1 from guardian_links where guardian_person_id=$1 and student_person_id=$2 and revoked_at is null and (expires_at is null or expires_at > now())", [ctx.personId, personId]));
  if (own) throw forbidden("fees.error.ownBenefit");
}

// ───────────── Shared input parsing ─────────────

export interface PlanItem {
  label: string;
  amountMinor: number;
  scholarshipApplies: boolean;
}
export interface PlanShare {
  dueDate: string;
  shareBp: number;
}

const itemSchema = z.object({ label: z.string(), amount: z.string(), scholarshipApplies: z.boolean() });
const shareSchema = z.object({ dueDate: z.string(), percent: z.string() });
const currencySchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z]{3}$/.test(v), "v.currency");

function amountError(raw: string, currency: string): { minor: number } | { error: string } {
  if (!raw.trim()) return { error: "v.required" };
  const minor = parseMoney(raw, currency);
  if (minor === null) return { error: "fees.error.amount" };
  if (minor === 0) return { error: "fees.error.amountPositive" };
  if (minor > MAX_MINOR) return { error: "fees.error.amountTooLarge" };
  return { minor };
}

function parseItems(raw: z.output<typeof itemSchema>[], currency: string, errors: Record<string, string>): PlanItem[] {
  if (!raw.length) errors.items = "fees.error.itemRequired";
  if (raw.length > MAX_ITEMS) errors.items = "fees.error.tooManyItems";
  const items = raw.slice(0, MAX_ITEMS).map((r, i) => {
    const label = nfc(r.label.trim());
    if (!label) errors[`items.${i}.label`] = "v.required";
    else if (label.length > 160) errors[`items.${i}.label`] = "v.invalid";
    const a = amountError(r.amount, currency);
    if ("error" in a) errors[`items.${i}.amount`] = a.error;
    return { label, amountMinor: "minor" in a ? a.minor : 0, scholarshipApplies: r.scholarshipApplies };
  });
  if (sumMinor(items.map((i) => i.amountMinor)) > MAX_MINOR) errors.items = "fees.error.amountTooLarge";
  return items;
}

/** Due dates with percentages that add up to exactly 100%, ordered by date. */
function parseShares(raw: z.output<typeof shareSchema>[], errors: Record<string, string>): PlanShare[] {
  if (!raw.length) errors.installments = "fees.error.dateRequired";
  if (raw.length > MAX_INSTALLMENTS) errors.installments = "fees.error.tooManyDates";
  const seen = new Set<string>();
  let bad = false;
  const shares = raw.slice(0, MAX_INSTALLMENTS).map((r, i) => {
    const dueDate = r.dueDate.trim();
    if (!dueDate) errors[`installments.${i}.dueDate`] = "v.required";
    else if (!isRealDate(dueDate)) errors[`installments.${i}.dueDate`] = "v.date";
    else if (seen.has(dueDate)) errors[`installments.${i}.dueDate`] = "fees.error.duplicateDate";
    seen.add(dueDate);
    const bp = parsePercentBp(r.percent);
    if (!bp) {
      errors[`installments.${i}.percent`] = "fees.error.percent";
      bad = true;
    }
    return { dueDate, shareBp: bp ?? 0 };
  });
  if (!bad && shares.length && !errors.installments && sumMinor(shares.map((s) => s.shareBp)) !== 10_000) errors.installments = "fees.error.percentTotal";
  return shares.sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
}

const throwIf = (errors: Record<string, string>) => {
  if (Object.keys(errors).length) throw invalid(errors);
};
const chargeItems = (items: PlanItem[]): ChargeItem[] => items.map((i) => ({ description: i.label, amountMinor: i.amountMinor, scholarshipApplies: i.scholarshipApplies }));
const fingerprint = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
function scheduleFor(total: number, shares: PlanShare[]) {
  const parts = splitByShares(
    total,
    shares.map((s) => s.shareBp),
  );
  return shares.map((s, i) => ({ dueDate: s.dueDate, amountMinor: parts[i] }));
}

// ───────────── Settings ─────────────

export interface FinanceSettings {
  paymentInstructions: string | null;
  receiptNote: string | null;
}
const readSettings = async (tx: Queryable): Promise<FinanceSettings> => {
  const r = await one<{ payment_instructions: string | null; receipt_note: string | null }>(tx, "select payment_instructions, receipt_note from finance_settings");
  return { paymentInstructions: r?.payment_instructions ?? null, receiptNote: r?.receipt_note ?? null };
};

export async function getFinanceSettings(ctx: WorkspaceCtx): Promise<FinanceSettings> {
  assertView(ctx);
  return ctxTx(ctx, readSettings);
}

export async function saveFinanceSettings(ctx: WorkspaceCtx, input: unknown) {
  assertManageDefinitions(ctx);
  const d = parse(z.object({ paymentInstructions: optText(2000), receiptNote: optText(1000) }), input);
  await ctxTx(ctx, async (tx) => {
    const cur = await readSettings(tx);
    const fields = (["paymentInstructions", "receiptNote"] as const).filter((k) => cur[k] !== d[k]);
    if (!fields.length) return;
    await tx.query(
      `insert into finance_settings (institution_id, payment_instructions, receipt_note, updated_by) values ($1,$2,$3,$4)
       on conflict (institution_id) do update set payment_instructions=excluded.payment_instructions, receipt_note=excluded.receipt_note, updated_by=excluded.updated_by, updated_at=now()`,
      [ctx.institution.id, d.paymentInstructions, d.receiptNote, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "finance.settings_updated", "institution", ctx.institution.id, { fields });
  });
}

// ───────────── Fee plans ─────────────

export type PlanStatus = "draft" | "active" | "archived";
export interface PlanRow {
  id: string;
  name: string;
  currency: string;
  status: PlanStatus;
  description: string | null;
  period_id: string | null;
  period_name: string | null;
  program_id: string | null;
  program_name: string | null;
  version: number;
  total_minor: number;
  item_count: number;
  /** Learners with an issued invoice from this plan, within the caller's campuses. */
  billed: number;
  /** Items, currency and schedule are fixed once any invoice was made from the plan. */
  locked: boolean;
}
export interface PlanDetail extends PlanRow {
  items: PlanItem[];
  installments: PlanShare[];
}

const PLAN_SQL = `
  select f.id, f.name, f.currency, f.status, f.description, f.period_id, ap.name as period_name, f.program_id, pr.name as program_name, f.version,
         coalesce((select sum(i.amount_minor) from fee_plan_items i where i.plan_id=f.id), 0)::bigint as total_minor,
         (select count(*) from fee_plan_items i where i.plan_id=f.id)::int as item_count,
         (select count(*) from invoices v join student_profiles sp on sp.person_id=v.person_id
           where v.fee_plan_id=f.id and v.status='issued' and ($1::uuid[] is null or sp.campus_id = any($1::uuid[])))::int as billed,
         exists (select 1 from invoices v where v.fee_plan_id=f.id) as locked
    from fee_plans f left join academic_periods ap on ap.id=f.period_id left join programs pr on pr.id=f.program_id`;

async function planParts(tx: Queryable, planId: string): Promise<{ items: PlanItem[]; installments: PlanShare[] }> {
  const items = await many<{ label: string; amount_minor: number; scholarship_applies: boolean }>(tx, "select label, amount_minor, scholarship_applies from fee_plan_items where plan_id=$1 order by sort, id", [planId]);
  const shares = await many<{ due_date: string; share_bp: number }>(tx, "select due_date, share_bp from fee_plan_installments where plan_id=$1 order by due_date", [planId]);
  return {
    items: items.map((i) => ({ label: i.label, amountMinor: i.amount_minor, scholarshipApplies: i.scholarship_applies })),
    installments: shares.map((s) => ({ dueDate: s.due_date, shareBp: s.share_bp })),
  };
}

export async function listPlans(ctx: WorkspaceCtx): Promise<PlanRow[]> {
  assertView(ctx);
  return ctxTx(ctx, (tx) => many<PlanRow>(tx, `${PLAN_SQL} order by array_position(array['active','draft','archived'], f.status), f.created_at desc, f.name`, [financeScope(ctx)]));
}

export async function getPlan(ctx: WorkspaceCtx, planId: string): Promise<PlanDetail> {
  assertView(ctx);
  if (!isUuid(planId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const p = await one<PlanRow>(tx, `${PLAN_SQL} where f.id=$2`, [financeScope(ctx), planId]);
    if (!p) throw notFound();
    return { ...p, ...(await planParts(tx, planId)) };
  });
}

/** Periods and programmes a plan can be linked to (names only). */
export async function planOptions(ctx: WorkspaceCtx) {
  assertView(ctx);
  return ctxTx(ctx, async (tx) => ({
    periods: await many<{ id: string; name: string }>(tx, "select id, name from academic_periods where status <> 'closed' order by start_date desc, name"),
    programs: await many<{ id: string; name: string }>(tx, "select id, name from programs where archived_at is null order by name"),
  }));
}

const planSchema = z.object({
  name: reqText(120),
  currency: z.string().optional(),
  periodId: optUuid,
  programId: optUuid,
  description: optText(1000),
  items: z.array(itemSchema).max(200).optional(),
  installments: z.array(shareSchema).max(200).optional(),
});

async function checkPlanLinks(tx: Queryable, d: { periodId: string | null; programId: string | null }) {
  const errors: Record<string, string> = {};
  if (d.periodId && !(await one(tx, "select 1 from academic_periods where id=$1", [d.periodId]))) errors.periodId = "v.invalid";
  if (d.programId && !(await one(tx, "select 1 from programs where id=$1", [d.programId]))) errors.programId = "v.invalid";
  throwIf(errors);
}

function planTerms(d: z.output<typeof planSchema>, fallbackCurrency: string) {
  const { currency } = parse(z.object({ currency: currencySchema }), { currency: d.currency || fallbackCurrency });
  const errors: Record<string, string> = {};
  const items = parseItems(d.items ?? [], currency, errors);
  const installments = parseShares(d.installments ?? [], errors);
  throwIf(errors);
  return { currency, items, installments };
}

async function writePlanParts(tx: Queryable, ctx: WorkspaceCtx, planId: string, items: PlanItem[], installments: PlanShare[]) {
  await tx.query("delete from fee_plan_items where plan_id=$1", [planId]);
  await tx.query("delete from fee_plan_installments where plan_id=$1", [planId]);
  for (const [i, it] of items.entries())
    await tx.query("insert into fee_plan_items (institution_id, plan_id, label, amount_minor, scholarship_applies, sort) values ($1,$2,$3,$4,$5,$6)", [
      ctx.institution.id,
      planId,
      it.label,
      it.amountMinor,
      it.scholarshipApplies,
      i,
    ]);
  for (const s of installments)
    await tx.query("insert into fee_plan_installments (institution_id, plan_id, due_date, share_bp) values ($1,$2,$3,$4)", [ctx.institution.id, planId, s.dueDate, s.shareBp]);
}

/** Callers check permission and validate first. Also used by the demo seed. */
export async function insertPlan(tx: Queryable, ctx: WorkspaceCtx, d: { name: string; currency: string; periodId: string | null; programId: string | null; description: string | null; items: PlanItem[]; installments: PlanShare[] }): Promise<{ id: string }> {
  const r = await one<{ id: string }>(
    tx,
    "insert into fee_plans (institution_id, name, currency, period_id, program_id, description, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [ctx.institution.id, d.name, d.currency, d.periodId, d.programId, d.description, ctx.user.id],
  );
  await writePlanParts(tx, ctx, r!.id, d.items, d.installments);
  return r!;
}

export async function createPlan(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertManageDefinitions(ctx);
  const d = parse(planSchema, input);
  const terms = planTerms(d, ctx.institution.currency);
  return ctxTx(ctx, async (tx) => {
    await checkPlanLinks(tx, d);
    const r = await insertPlan(tx, ctx, { ...d, ...terms });
    await audit(tx, ctx.institution.id, "fee_plan.created", "fee_plan", r.id, { currency: terms.currency });
    return r;
  });
}

interface PlanCore {
  id: string;
  name: string;
  currency: string;
  status: PlanStatus;
  version: number;
  description: string | null;
  period_id: string | null;
  program_id: string | null;
}
/** With `lock`, editing and billing the same plan take turns. */
export async function loadPlan(tx: Queryable, planId: string, lock: boolean): Promise<PlanCore> {
  if (!isUuid(planId)) throw notFound();
  const p = await one<PlanCore>(tx, `select id, name, currency, status, version, description, period_id, program_id from fee_plans where id=$1${lock ? " for update" : ""}`, [planId]);
  if (!p) throw notFound();
  return p;
}

/** Save a plan. After the first invoice only its name, description, period and programme can change. */
export async function updatePlan(ctx: WorkspaceCtx, planId: string, input: unknown, version: number) {
  assertManageDefinitions(ctx);
  const d = parse(planSchema, input);
  await ctxTx(ctx, async (tx) => {
    const p = await loadPlan(tx, planId, true);
    if (p.status === "archived") throw conflict("fees.error.planArchived");
    if (p.version !== Number(version)) throw conflict("fees.error.planChanged");
    await checkPlanLinks(tx, d);
    const locked = !!(await one(tx, "select 1 from invoices where fee_plan_id=$1 limit 1", [planId]));
    if (!locked || d.items || d.installments || (d.currency && d.currency !== p.currency)) {
      const cur = await planParts(tx, planId);
      if (locked && (!d.items || !d.installments)) throw conflict("fees.error.planLocked");
      const terms = planTerms(d, p.currency);
      const same = JSON.stringify([terms.currency, terms.items, terms.installments]) === JSON.stringify([p.currency, cur.items, cur.installments]);
      if (locked && !same) throw conflict("fees.error.planLocked");
      if (!same) {
        await writePlanParts(tx, ctx, planId, terms.items, terms.installments);
        await tx.query("update fee_plans set currency=$2 where id=$1", [planId, terms.currency]);
      }
    }
    await tx.query("update fee_plans set name=$2, description=$3, period_id=$4, program_id=$5, version=version+1 where id=$1", [planId, d.name, d.description, d.periodId, d.programId]);
    await audit(tx, ctx.institution.id, "fee_plan.updated", "fee_plan", planId, { version: p.version + 1 });
  });
}

const NEXT_STATUS: Record<PlanStatus, PlanStatus | null> = { draft: "active", active: "archived", archived: null };

export async function setPlanStatus(ctx: WorkspaceCtx, planId: string, to: string, version: number) {
  assertManageDefinitions(ctx);
  await ctxTx(ctx, async (tx) => {
    const p = await loadPlan(tx, planId, true);
    if (p.status === to) return; // repeated tap
    if (NEXT_STATUS[p.status] !== to) throw conflict("fees.error.planStatus");
    if (p.version !== Number(version)) throw conflict("fees.error.planChanged");
    await tx.query("update fee_plans set status=$2, version=version+1 where id=$1", [planId, to]);
    await audit(tx, ctx.institution.id, "fee_plan.status_changed", "fee_plan", planId, { from: p.status, to });
  });
}

/** New draft with the same items and schedule. The way to change a plan that was already billed. */
export async function copyPlan(ctx: WorkspaceCtx, planId: string, name: string): Promise<{ id: string }> {
  assertManageDefinitions(ctx);
  const n = parse(reqText(300), name).slice(0, 120);
  return ctxTx(ctx, async (tx) => {
    const p = await loadPlan(tx, planId, false);
    const r = await insertPlan(tx, ctx, { name: n, currency: p.currency, periodId: p.period_id, programId: p.program_id, description: p.description, ...(await planParts(tx, planId)) });
    await audit(tx, ctx.institution.id, "fee_plan.created", "fee_plan", r.id, { currency: p.currency, copiedFrom: planId });
    return r;
  });
}

/** Drafts were never used for billing, so a mistaken one can be removed. */
export async function deleteDraftPlan(ctx: WorkspaceCtx, planId: string) {
  assertManageDefinitions(ctx);
  await ctxTx(ctx, async (tx) => {
    const p = await loadPlan(tx, planId, true);
    if (p.status !== "draft") throw conflict("fees.error.planStatus");
    await writePlanParts(tx, ctx, planId, [], []);
    await tx.query("delete from fee_plans where id=$1", [planId]);
    await audit(tx, ctx.institution.id, "fee_plan.deleted", "fee_plan", planId, {});
  });
}

// ───────────── Scholarships and awards ─────────────

export interface ScholarshipRow {
  id: string;
  name: string;
  kind: "percent" | "fixed";
  percent_bp: number | null;
  amount_minor: number | null;
  currency: string | null;
  archived_at: Date | null;
  /** Awards in force or still to start, within the caller's campuses. */
  open_awards: number;
}

export async function listScholarships(ctx: WorkspaceCtx): Promise<ScholarshipRow[]> {
  assertView(ctx);
  return ctxTx(ctx, (tx) =>
    many<ScholarshipRow>(
      tx,
      `select s.id, s.name, s.kind, s.percent_bp, s.amount_minor, s.currency, s.archived_at,
              (select count(*) from scholarship_awards a join student_profiles sp on sp.person_id=a.person_id
                where a.scholarship_id=s.id and (a.end_date is null or a.end_date >= $1) and ($2::uuid[] is null or sp.campus_id = any($2::uuid[])))::int as open_awards
         from scholarships s order by (s.archived_at is not null), lower(s.name)`,
      [ctx.today, financeScope(ctx)],
    ),
  );
}

const scholarshipSchema = z.object({ name: reqText(120), kind: z.enum(["percent", "fixed"]), percent: z.string().optional(), amount: z.string().optional(), currency: z.string().optional() });

function scholarshipValue(ctx: WorkspaceCtx, d: z.output<typeof scholarshipSchema>) {
  if (d.kind === "percent") {
    const bp = parsePercentBp(d.percent ?? "");
    if (!bp) throw invalid({ percent: "fees.error.percent" });
    return { percentBp: bp, amountMinor: null, currency: null };
  }
  const { currency } = parse(z.object({ currency: currencySchema }), { currency: d.currency || ctx.institution.currency });
  const a = amountError(d.amount ?? "", currency);
  if ("error" in a) throw invalid({ amount: a.error });
  return { percentBp: null, amountMinor: a.minor, currency };
}

export async function createScholarship(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertManageDefinitions(ctx);
  const d = parse(scholarshipSchema, input);
  const v = scholarshipValue(ctx, d);
  try {
    return await ctxTx(ctx, async (tx) => {
      const r = await one<{ id: string }>(tx, "insert into scholarships (institution_id, name, kind, percent_bp, amount_minor, currency, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id", [
        ctx.institution.id,
        d.name,
        d.kind,
        v.percentBp,
        v.amountMinor,
        v.currency,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "scholarship.created", "scholarship", r!.id, { kind: d.kind });
      return r!;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw invalid({ name: "fees.error.scholarshipExists" });
    throw e;
  }
}

/** Changes apply to invoices issued from now on; issued invoices keep their amounts. */
export async function updateScholarship(ctx: WorkspaceCtx, id: string, input: unknown) {
  assertManageDefinitions(ctx);
  if (!isUuid(id)) throw notFound();
  const d = parse(scholarshipSchema, input);
  const v = scholarshipValue(ctx, d);
  try {
    await ctxTx(ctx, async (tx) => {
      const r = await one(tx, "update scholarships set name=$2, kind=$3, percent_bp=$4, amount_minor=$5, currency=$6 where id=$1 and archived_at is null returning id", [
        id,
        d.name,
        d.kind,
        v.percentBp,
        v.amountMinor,
        v.currency,
      ]);
      if (!r) throw notFound();
      await audit(tx, ctx.institution.id, "scholarship.updated", "scholarship", id, { kind: d.kind });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw invalid({ name: "fees.error.scholarshipExists" });
    throw e;
  }
}

export async function archiveScholarship(ctx: WorkspaceCtx, id: string) {
  assertManageDefinitions(ctx);
  if (!isUuid(id)) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ archived_at: Date | null }>(tx, "select archived_at from scholarships where id=$1 for update", [id]);
    if (!s) throw notFound();
    if (s.archived_at) return;
    if (await one(tx, "select 1 from scholarship_awards where scholarship_id=$1 and (end_date is null or end_date >= $2) limit 1", [id, ctx.today])) throw conflict("fees.error.scholarshipInUse");
    await tx.query("update scholarships set archived_at=now() where id=$1", [id]);
    await audit(tx, ctx.institution.id, "scholarship.archived", "scholarship", id, {});
  });
}

export interface AwardRow {
  id: string;
  scholarship_id: string;
  scholarship_name: string;
  kind: "percent" | "fixed";
  percent_bp: number | null;
  amount_minor: number | null;
  currency: string | null;
  person_id: string;
  student_name: string;
  student_number: string;
  start_date: string;
  end_date: string | null;
  reason: string;
  end_reason: string | null;
  awarded_by_name: string | null;
  state: "active" | "upcoming" | "ended";
}

const AWARD_SQL = `
  select a.id, a.scholarship_id, s.name as scholarship_name, s.kind, s.percent_bp, s.amount_minor, s.currency, a.person_id,
         p.display_name as student_name, sp.student_number, a.start_date, a.end_date, a.reason, a.end_reason, u.display_name as awarded_by_name
    from scholarship_awards a join scholarships s on s.id=a.scholarship_id join student_profiles sp on sp.person_id=a.person_id
    join people p on p.id=a.person_id left join users u on u.id=a.awarded_by`;
const withAwardState = (ctx: WorkspaceCtx, r: Omit<AwardRow, "state">): AwardRow => ({
  ...r,
  state: r.end_date !== null && (r.end_date < ctx.today || r.end_date < r.start_date) ? "ended" : r.start_date > ctx.today ? "upcoming" : "active",
});

export const AWARD_LIST_LIMIT = 200;
export async function listAwards(ctx: WorkspaceCtx): Promise<AwardRow[]> {
  assertView(ctx);
  const rows = await ctxTx(ctx, (tx) =>
    many<Omit<AwardRow, "state">>(
      tx,
      `${AWARD_SQL} where ($1::uuid[] is null or sp.campus_id = any($1::uuid[]))
        order by (a.end_date is not null and a.end_date < $2), p.display_name, a.start_date desc limit ${AWARD_LIST_LIMIT}`,
      [financeScope(ctx), ctx.today],
    ),
  );
  return rows.map((r) => withAwardState(ctx, r));
}

/** Awards and issuing for one learner take turns, so a preview can't miss an award made meanwhile. */
const lockStudents = (tx: Queryable, ids: string[]) => tx.query("select person_id from student_profiles where person_id = any($1::uuid[]) order by person_id for no key update", [ids]);

export async function awardScholarship(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertManage(ctx);
  const d = parse(z.object({ scholarshipId: uuid, personId: uuid, startDate: day, reason: reqText(500) }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      await managedStudent(tx, ctx, d.personId);
      await assertNotOwnBenefit(tx, ctx, d.personId);
      await lockStudents(tx, [d.personId]);
      const s = await one<{ archived_at: Date | null }>(tx, "select archived_at from scholarships where id=$1 for share", [d.scholarshipId]);
      if (!s) throw notFound();
      if (s.archived_at) throw conflict("fees.error.scholarshipArchived");
      // The same scholarship can't apply twice on one day.
      const overlap = await one(tx, "select 1 from scholarship_awards where scholarship_id=$1 and person_id=$2 and (end_date is null or (end_date >= $3 and end_date >= start_date)) limit 1", [
        d.scholarshipId,
        d.personId,
        d.startDate,
      ]);
      if (overlap) throw conflict("fees.error.awardExists");
      const r = await one<{ id: string }>(tx, "insert into scholarship_awards (institution_id, scholarship_id, person_id, start_date, reason, awarded_by) values ($1,$2,$3,$4,$5,$6) returning id", [
        ctx.institution.id,
        d.scholarshipId,
        d.personId,
        d.startDate,
        d.reason,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "scholarship.awarded", "person", d.personId, { awardId: r!.id, scholarshipId: d.scholarshipId });
      return r!;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("fees.error.awardExists");
    throw e;
  }
}

/** The end date is the last day the award applies. The day before its start cancels it unused. */
export async function endAward(ctx: WorkspaceCtx, awardId: string, input: unknown) {
  assertManage(ctx);
  if (!isUuid(awardId)) throw notFound();
  const d = parse(z.object({ endDate: day, reason: reqText(500) }), input);
  await ctxTx(ctx, async (tx) => {
    const a = await one<{ person_id: string; start_date: string }>(tx, "select person_id, start_date from scholarship_awards where id=$1", [awardId]);
    if (!a) throw notFound();
    await managedStudent(tx, ctx, a.person_id);
    await lockStudents(tx, [a.person_id]);
    if (d.endDate < addDays(a.start_date, -1)) throw invalid({ endDate: "fees.error.awardEndDate" });
    const r = await one(tx, "update scholarship_awards set end_date=$2, ended_by=$3, ended_at=now(), end_reason=$4 where id=$1 and end_date is null returning id", [awardId, d.endDate, ctx.user.id, d.reason]);
    if (!r) throw conflict("fees.error.awardEnded");
    await audit(tx, ctx.institution.id, "scholarship.award_ended", "person", a.person_id, { awardId, endDate: d.endDate });
  });
}

/** Awards in force on a date, oldest first: the order in which they are applied. */
async function awardsOn(tx: Queryable, personIds: string[], onDate: string): Promise<Map<string, AwardInput[]>> {
  const rows = await many<{ id: string; person_id: string; name: string; kind: "percent" | "fixed"; percent_bp: number | null; amount_minor: number | null; currency: string | null }>(
    tx,
    `select a.id, a.person_id, s.name, s.kind, s.percent_bp, s.amount_minor, s.currency
       from scholarship_awards a join scholarships s on s.id=a.scholarship_id
      where a.person_id = any($1::uuid[]) and a.start_date <= $2 and (a.end_date is null or a.end_date >= $2)
      order by a.start_date, a.created_at, a.id`,
    [personIds, onDate],
  );
  const out = new Map<string, AwardInput[]>();
  for (const r of rows) {
    const list = out.get(r.person_id) ?? [];
    list.push({ awardId: r.id, name: r.name, kind: r.kind, percentBp: r.percent_bp, amountMinor: r.amount_minor, currency: r.currency });
    out.set(r.person_id, list);
  }
  return out;
}

// ───────────── Choosing learners ─────────────

const STUDENT_SQL = `
  select sp.person_id, sp.student_number, p.display_name, p.local_name, sp.campus_id, c.name as campus_name, sp.status
    from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id`;
const studentMatches = (n: number) => `(lower(p.display_name) like $${n} or lower(coalesce(p.local_name,'')) like $${n} or lower(coalesce(p.latin_name,'')) like $${n} or lower(sp.student_number) like $${n})`;

/** Classes and programmes to choose from. Names only; no class records are opened. */
export async function billingGroups(ctx: WorkspaceCtx) {
  assertManage(ctx);
  return ctxTx(ctx, async (tx) => ({
    sections: await many<{ id: string; name: string; campus_name: string; period_name: string | null }>(
      tx,
      `select s.id, s.name, c.name as campus_name, ap.name as period_name from sections s join campuses c on c.id=s.campus_id left join academic_periods ap on ap.id=s.period_id
        where s.archived_at is null and ($1::uuid[] is null or s.campus_id = any($1::uuid[])) order by ap.start_date desc nulls last, s.name`,
      [campusScope(ctx, "fees.manage")],
    ),
    programs: await many<{ id: string; name: string }>(tx, "select id, name from programs where archived_at is null order by name"),
  }));
}

export interface BillableStudent extends BillingStudent {
  classes: string | null;
}

/** Billing details of learners in a class or programme, or matching a name or number. */
export async function findBillable(ctx: WorkspaceCtx, input: unknown): Promise<BillableStudent[]> {
  assertManage(ctx);
  const f = parse(z.object({ sectionId: optUuid, programId: optUuid, q: optText(100) }), input);
  const current = "(e.end_date is null or e.end_date >= $2)";
  const params: unknown[] = [campusScope(ctx, "fees.manage"), ctx.today];
  let where: string;
  let limit = MAX_BATCH + 1; // one more, so the caller can say that the group is too large
  if (f.sectionId) {
    params.push(f.sectionId);
    where = `exists (select 1 from enrollments e where e.person_id=sp.person_id and e.section_id=$3 and ${current})`;
  } else if (f.programId) {
    params.push(f.programId);
    where = `(exists (select 1 from program_enrollments e where e.person_id=sp.person_id and e.program_id=$3 and ${current})
           or exists (select 1 from enrollments e join sections s on s.id=e.section_id where e.person_id=sp.person_id and s.program_id=$3 and ${current}))`;
  } else if (f.q) {
    params.push(likeTerm(f.q));
    where = studentMatches(3);
    limit = 20;
  } else return [];
  return ctxTx(ctx, (tx) =>
    many<BillableStudent>(
      tx,
      `select x.*, (select string_agg(distinct s.name, ', ' order by s.name) from enrollments e join sections s on s.id=e.section_id
                     where e.person_id=x.person_id and s.archived_at is null and ${current}) as classes
         from (${STUDENT_SQL} where ($1::uuid[] is null or sp.campus_id = any($1::uuid[])) and ${where} order by p.display_name, sp.student_number limit ${limit}) x
        order by x.display_name, x.student_number`,
      params,
    ),
  );
}

/** Finance search for a learner by name or number: billing details only. */
export async function searchLearners(ctx: WorkspaceCtx, q: string, limit = 20): Promise<BillingStudent[]> {
  assertView(ctx);
  if (!q.trim()) return [];
  return ctxTx(ctx, (tx) =>
    many<BillingStudent>(tx, `${STUDENT_SQL} where ($1::uuid[] is null or sp.campus_id = any($1::uuid[])) and ${studentMatches(2)} order by p.display_name, sp.student_number limit $3`, [
      financeScope(ctx),
      likeTerm(q.slice(0, 100)),
      limit,
    ]),
  );
}

// ───────────── Billing a plan ─────────────

export interface BatchRow {
  student: BillingStudent;
  outcome: "bill" | "already_billed" | "inactive";
  existing: { id: string; number: string } | null;
  lines: InvoiceLineDraft[];
  totalMinor: number;
  installments: { dueDate: string; amountMinor: number }[];
  /** Fixed scholarships in another currency: not applied, named so the officer can act. */
  skippedAwards: string[];
}
export interface BatchPreview {
  planId: string;
  planName: string;
  currency: string;
  issuedOn: string;
  rows: BatchRow[];
  toBill: number;
  alreadyBilled: number;
  inactive: number;
  totalMinor: number;
  /** Changes whenever anything on the preview changes. */
  hash: string;
}

const personIdsSchema = z.object({ personIds: z.preprocess((v) => (Array.isArray(v) ? [...new Set(v)] : v), z.array(uuid).min(1, "fees.error.noLearners").max(MAX_BATCH, "fees.error.tooManyLearners")) });
function uniqueIds(ids: unknown): string[] {
  const r = personIdsSchema.safeParse({ personIds: ids });
  if (r.success) return r.data.personIds;
  // The form has no single field for this, so the message itself says what is wrong.
  const fields = zodFields(r.error.issues);
  throw invalid(fields, fields.personIds?.startsWith("fees.") ? fields.personIds : "error.validation");
}

export async function computeBatch(tx: Queryable, ctx: WorkspaceCtx, plan: PlanCore, personIds: string[]): Promise<BatchPreview> {
  if (plan.status !== "active") throw conflict("fees.error.planNotActive");
  const { items, installments } = await planParts(tx, plan.id);
  const students = await many<BillingStudent>(
    tx,
    `${STUDENT_SQL} where sp.person_id = any($1::uuid[]) and ($2::uuid[] is null or sp.campus_id = any($2::uuid[])) order by p.display_name, sp.student_number`,
    [personIds, campusScope(ctx, "fees.manage")],
  );
  if (students.length !== personIds.length) throw notFound();
  const existing = await many<{ id: string; number: string; person_id: string }>(tx, "select id, number, person_id from invoices where fee_plan_id=$1 and status='issued' and person_id = any($2::uuid[])", [
    plan.id,
    personIds,
  ]);
  const billed = new Map(existing.map((b) => [b.person_id, b]));
  const awards = await awardsOn(tx, personIds, ctx.today);
  const rows = students.map((student): BatchRow => {
    const b = billed.get(student.person_id);
    const mine = awards.get(student.person_id) ?? [];
    const r = buildInvoiceLines(chargeItems(items), mine, plan.currency);
    return {
      student,
      outcome: b ? "already_billed" : student.status !== "active" ? "inactive" : "bill",
      existing: b ? { id: b.id, number: b.number } : null,
      lines: r.lines,
      totalMinor: r.totalMinor,
      installments: scheduleFor(r.totalMinor, installments),
      skippedAwards: mine.filter((a) => r.skippedAwardIds.includes(a.awardId)).map((a) => a.name),
    };
  });
  const bill = rows.filter((r) => r.outcome === "bill");
  return {
    planId: plan.id,
    planName: plan.name,
    currency: plan.currency,
    issuedOn: ctx.today,
    rows,
    toBill: bill.length,
    alreadyBilled: rows.filter((r) => r.outcome === "already_billed").length,
    inactive: rows.filter((r) => r.outcome === "inactive").length,
    totalMinor: sumMinor(bill.map((r) => r.totalMinor)),
    hash: fingerprint([plan.id, plan.version, plan.name, plan.currency, ctx.today, rows.map((r) => [r.student.person_id, r.outcome, r.lines, r.installments, r.skippedAwards])]),
  };
}

export async function previewBatch(ctx: WorkspaceCtx, input: { planId: string; personIds: string[] }): Promise<BatchPreview> {
  assertManage(ctx);
  const ids = uniqueIds(input.personIds);
  return ctxTx(ctx, async (tx) => computeBatch(tx, ctx, await loadPlan(tx, input.planId, false), ids));
}

export interface BatchResult {
  issued: number;
  skipped: number;
  firstNumber: string;
  lastNumber: string;
  invoiceIds: string[];
  /** True when this request had already been completed and nothing new was written. */
  repeated: boolean;
}

/** Issue what the preview showed, in one transaction. Everything is computed again on the server. */
export async function issueBatch(ctx: WorkspaceCtx, input: { planId: string; personIds: string[]; previewHash: string; requestKey: string }): Promise<BatchResult> {
  assertManage(ctx);
  const ids = uniqueIds(input.personIds);
  const { requestKey } = parse(z.object({ requestKey: requestKeySchema }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const plan = await loadPlan(tx, input.planId, true);
      const prior = await many<{ id: string; number: string; person_id: string; fee_plan_id: string | null }>(
        tx,
        "select id, number, person_id, fee_plan_id from invoices where starts_with(request_key, $1) order by number",
        [`${requestKey}:`],
      );
      if (prior.length) {
        const done = new Set(prior.map((p) => p.person_id));
        const others = ids.filter((id) => !done.has(id));
        // Learners left out the first time must be ones that could not be billed.
        const added =
          others.length > 0 &&
          !!(await one(
            tx,
            `select 1 from student_profiles sp where sp.person_id = any($1::uuid[]) and sp.status='active'
                and not exists (select 1 from invoices i where i.person_id=sp.person_id and i.fee_plan_id=$2 and i.status='issued') limit 1`,
            [others, plan.id],
          ));
        if (added || prior.some((p) => p.fee_plan_id !== plan.id || !ids.includes(p.person_id))) throw conflict("fees.error.requestReused");
        return { issued: prior.length, skipped: others.length, firstNumber: prior[0].number, lastNumber: prior[prior.length - 1].number, invoiceIds: prior.map((p) => p.id), repeated: true };
      }
      await lockStudents(tx, ids);
      const preview = await computeBatch(tx, ctx, plan, ids);
      if (preview.hash !== input.previewHash) throw conflict("fees.error.previewStale", { stale: true });
      const rows = preview.rows.filter((r) => r.outcome === "bill");
      if (!rows.length) throw conflict("fees.error.nothingToBill");
      const made: { id: string; number: string }[] = [];
      for (const r of rows)
        made.push(
          await insertInvoice(tx, ctx, {
            student: r.student,
            description: plan.name,
            currency: plan.currency,
            lines: r.lines,
            installments: r.installments,
            issuedOn: preview.issuedOn,
            feePlanId: plan.id,
            requestKey: `${requestKey}:${r.student.person_id}`,
          }),
        );
      const firstNumber = made[0].number;
      const lastNumber = made[made.length - 1].number;
      const skipped = preview.rows.length - made.length;
      await audit(tx, ctx.institution.id, "invoice.batch_issued", "fee_plan", plan.id, { issued: made.length, skipped, firstNumber, lastNumber });
      await noticeInvoices(tx, ctx, rows.map((r) => r.student.person_id), made[0].id);
      return { issued: made.length, skipped, firstNumber, lastNumber, invoiceIds: made.map((m) => m.id), repeated: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "invoices_plan_once_uq")) throw conflict("fees.error.previewStale", { stale: true });
    throw e;
  }
}

// ───────────── Single invoice ─────────────

const singleSchema = z.object({
  personId: uuid,
  description: reqText(200),
  currency: currencySchema,
  items: z.array(itemSchema).max(200),
  installments: z.array(shareSchema).max(200),
  awardIds: z.array(uuid).max(50).default([]),
  note: optText(500),
});

export interface SinglePreview {
  student: BillingStudent;
  description: string;
  currency: string;
  note: string | null;
  issuedOn: string;
  lines: InvoiceLineDraft[];
  totalMinor: number;
  installments: { dueDate: string; amountMinor: number }[];
  skippedAwards: string[];
  hash: string;
}

function parseSingle(input: unknown) {
  const d = parse(singleSchema, input);
  const errors: Record<string, string> = {};
  const items = parseItems(d.items, d.currency, errors);
  const shares = parseShares(d.installments, errors);
  throwIf(errors);
  return { ...d, items, shares };
}

async function computeSingle(tx: Queryable, ctx: WorkspaceCtx, d: ReturnType<typeof parseSingle>): Promise<SinglePreview> {
  const student = await managedStudent(tx, ctx, d.personId);
  // Only awards in force today count. One that ended after the preview changes the fingerprint.
  const chosen = ((await awardsOn(tx, [d.personId], ctx.today)).get(d.personId) ?? []).filter((a) => d.awardIds.includes(a.awardId));
  const r = buildInvoiceLines(chargeItems(d.items), chosen, d.currency);
  const p = {
    student,
    description: d.description,
    currency: d.currency,
    note: d.note,
    issuedOn: ctx.today,
    lines: r.lines,
    totalMinor: r.totalMinor,
    installments: scheduleFor(r.totalMinor, d.shares),
    skippedAwards: chosen.filter((a) => r.skippedAwardIds.includes(a.awardId)).map((a) => a.name),
  };
  return { ...p, hash: fingerprint([student.person_id, p.description, p.currency, p.note, p.issuedOn, p.lines, p.installments, p.skippedAwards]) };
}

/** What a new single invoice needs: the learner's billing details and awards in force today. */
export async function singleInvoiceForm(ctx: WorkspaceCtx, personId: string): Promise<{ student: BillingStudent; awards: AwardInput[] }> {
  assertManage(ctx);
  return ctxTx(ctx, async (tx) => {
    const student = await managedStudent(tx, ctx, personId);
    return { student, awards: (await awardsOn(tx, [personId], ctx.today)).get(personId) ?? [] };
  });
}

export async function previewSingle(ctx: WorkspaceCtx, input: unknown): Promise<SinglePreview> {
  assertManage(ctx);
  const d = parseSingle(input);
  return ctxTx(ctx, (tx) => computeSingle(tx, ctx, d));
}

export async function issueSingle(ctx: WorkspaceCtx, input: unknown, confirm: { previewHash: string; requestKey: string }): Promise<{ id: string; number: string; repeated: boolean }> {
  assertManage(ctx);
  const d = parseSingle(input);
  const { requestKey } = parse(z.object({ requestKey: requestKeySchema }), confirm);
  return ctxTx(ctx, async (tx) => {
    await managedStudent(tx, ctx, d.personId);
    await lockStudents(tx, [d.personId]);
    const prior = await one<{ id: string; number: string; person_id: string; description: string; currency: string; note: string | null }>(
      tx,
      "select id, number, person_id, description, currency, note from invoices where request_key=$1",
      [requestKey],
    );
    if (prior) {
      const charges = await many<{ description: string; amount_minor: number }>(tx, "select description, amount_minor from invoice_lines where invoice_id=$1 and kind='charge' order by sort", [prior.id]);
      const dates = await many<{ due_date: string }>(tx, "select due_date from invoice_installments where invoice_id=$1 order by due_date", [prior.id]);
      const same =
        JSON.stringify([prior.person_id, prior.description, prior.currency, prior.note, charges.map((c) => [c.description, c.amount_minor]), dates.map((x) => x.due_date)]) ===
        JSON.stringify([d.personId, d.description, d.currency, d.note, d.items.map((i) => [i.label, i.amountMinor]), d.shares.map((s) => s.dueDate)]);
      if (!same) throw conflict("fees.error.requestReused");
      return { id: prior.id, number: prior.number, repeated: true };
    }
    const p = await computeSingle(tx, ctx, d);
    if (p.hash !== confirm.previewHash) throw conflict("fees.error.previewStale", { stale: true });
    const r = await insertInvoice(tx, ctx, {
      student: p.student,
      description: p.description,
      currency: p.currency,
      lines: p.lines,
      installments: p.installments,
      issuedOn: p.issuedOn,
      note: p.note,
      requestKey,
    });
    await audit(tx, ctx.institution.id, "invoice.issued", "invoice", r.id, { number: r.number, personId: d.personId });
    await noticeInvoices(tx, ctx, [d.personId], r.id);
    return { id: r.id, number: r.number, repeated: false };
  });
}

// ───────────── Invoice list and page ─────────────

/** The learner's current campus decides who in finance sees an invoice. */
const inScope = (n: number) =>
  `($${n}::uuid[] is null or exists (select 1 from student_profiles sp where sp.institution_id=i.institution_id and sp.person_id=i.person_id and sp.campus_id = any($${n}::uuid[])))`;

export const INVOICE_FILTERS = ["open", "overdue", "paid", "void", "all"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];

export async function listInvoices(
  ctx: WorkspaceCtx,
  f: { filter?: InvoiceFilter; q?: string; planId?: string; page?: number } = {},
): Promise<{ rows: InvoiceBalance[]; total: number; page: number; pages: number }> {
  assertView(ctx);
  const filter = f.filter ?? "open";
  const params: unknown[] = [financeScope(ctx)];
  let where = inScope(1);
  if (filter === "void") where += " and i.status='void'";
  else if (filter !== "all") where += " and i.status='issued'";
  if (f.q?.trim()) {
    params.push(likeTerm(f.q.slice(0, 100)));
    const n = params.length;
    where += ` and (lower(i.number) like $${n} or exists (select 1 from student_profiles sp join people p on p.id=sp.person_id where sp.person_id=i.person_id and ${studentMatches(n)}))`;
  }
  if (f.planId) {
    if (!isUuid(f.planId)) throw notFound();
    params.push(f.planId);
    where += ` and i.fee_plan_id=$${params.length}`;
  }
  const all = (await ctxTx(ctx, (tx) => invoiceBalances(tx, ctx, where, params))).filter((r) =>
    filter === "open" ? r.balance_minor > 0 : filter === "overdue" ? r.overdue_minor > 0 : filter === "paid" ? r.state === "paid" : true,
  );
  const size = 50;
  const pages = Math.max(1, Math.ceil(all.length / size));
  const page = Math.min(Math.max(1, Math.trunc(f.page ?? 1) || 1), pages);
  return { rows: all.slice((page - 1) * size, page * size), total: all.length, page, pages };
}

export interface InvoiceDetail {
  access: "staff" | "self" | "guardian";
  invoice: InvoiceBalance;
  lines: { id: string; kind: "charge" | "scholarship"; description: string; amount_minor: number }[];
  /** Instalments with what is still to pay on each, earliest settled first. */
  schedule: { dueDate: string; amountMinor: number; remainingMinor: number; overdue: boolean }[];
  /** Extra charges not yet covered; due at once. */
  extraDueMinor: number;
  adjustments: { id: string; number: string; kind: "credit" | "charge"; amount_minor: number; reason: string; adjusted_on: string; by_name: string | null }[];
  payments: {
    id: string;
    receipt_number: string;
    received_on: string;
    method: string;
    amount_minor: number;
    reversal_number: string | null;
    reversed_on: string | null;
    reversal_reason: string | null;
  }[];
  paymentInstructions: string | null;
  /** Staff only; null for learners and guardians. */
  staff: { note: string | null; issuedBy: string | null; voidedBy: string | null; voidReason: string | null } | null;
  voidedAt: Date | null;
  canManage: boolean;
  canRecordPayment: boolean;
}

export async function getInvoice(ctx: WorkspaceCtx, invoiceId: string): Promise<InvoiceDetail> {
  assertModule(ctx, "fees");
  if (!isUuid(invoiceId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const [invoice] = await invoiceBalances(tx, ctx, "i.id=$1", [invoiceId]);
    const access = invoice ? await feeAccess(tx, ctx, invoice.person_id) : null;
    if (!invoice || !access) throw notFound();
    const isStaff = access === "staff";
    const lines = await many<InvoiceDetail["lines"][number]>(tx, "select id, kind, description, amount_minor from invoice_lines where invoice_id=$1 order by sort, id", [invoiceId]);
    const adjustments = await many<InvoiceDetail["adjustments"][number]>(
      tx,
      `select a.id, a.number, a.kind, a.amount_minor, a.reason, a.adjusted_on, u.display_name as by_name
         from invoice_adjustments a left join users u on u.id=a.created_by where a.invoice_id=$1 order by a.adjusted_on, a.created_at, a.number`,
      [invoiceId],
    );
    const payments = await many<InvoiceDetail["payments"][number]>(
      tx,
      `select p.id, p.receipt_number, p.received_on, p.method, pa.amount_minor, r.number as reversal_number, r.reversed_on, r.reason as reversal_reason
         from payment_allocations pa join payments p on p.id=pa.payment_id left join payment_reversals r on r.payment_id=p.id
        where pa.invoice_id=$1 order by p.received_on, p.created_at, p.receipt_number`,
      [invoiceId],
    );
    const extra = (await one<{ note: string | null; void_reason: string | null; voided_at: Date | null; issued_by_name: string | null; voided_by_name: string | null; campus_id: string }>(
      tx,
      `select i.note, i.void_reason, i.voided_at, ui.display_name as issued_by_name, uv.display_name as voided_by_name, sp.campus_id
         from invoices i join student_profiles sp on sp.person_id=i.person_id left join users ui on ui.id=i.issued_by left join users uv on uv.id=i.voided_by where i.id=$1`,
      [invoiceId],
    ))!;
    const open = invoice.status === "issued";
    // Same order as overdueOf(): extra charges first, then instalments by date.
    let cover = open ? invoice.paid_minor + invoice.credits_minor - invoice.charges_minor : invoice.total_minor;
    const extraDueMinor = Math.max(-cover, 0);
    cover = Math.max(cover, 0);
    const schedule = invoice.installments.map((s) => {
      const used = Math.min(cover, s.amountMinor);
      cover -= used;
      const remainingMinor = s.amountMinor - used;
      return { ...s, remainingMinor, overdue: remainingMinor > 0 && s.dueDate < ctx.today };
    });
    return {
      access,
      invoice,
      lines,
      schedule,
      extraDueMinor,
      adjustments: isStaff ? adjustments : adjustments.map((a) => ({ ...a, by_name: null })),
      payments: isStaff ? payments : payments.map((p) => ({ ...p, reversal_reason: null })),
      paymentInstructions: (await readSettings(tx)).paymentInstructions,
      staff: isStaff ? { note: extra.note, issuedBy: extra.issued_by_name, voidedBy: extra.voided_by_name, voidReason: extra.void_reason } : null,
      voidedAt: extra.voided_at,
      canManage: isStaff && open && inCampusScope(ctx, "fees.manage", extra.campus_id),
      canRecordPayment: isStaff && open && invoice.balance_minor > 0 && inCampusScope(ctx, "payments.record", extra.campus_id),
    };
  });
}

/** Lock an invoice for a change by a finance officer in campus scope. */
async function lockManaged(tx: Queryable, ctx: WorkspaceCtx, invoiceId: string): Promise<InvoiceBalance> {
  if (!isUuid(invoiceId)) throw notFound();
  const inv = (await lockInvoices(tx, ctx, [invoiceId])).get(invoiceId)!;
  await managedStudent(tx, ctx, inv.person_id);
  return inv;
}

/** Add a numbered credit or extra charge to an issued invoice. The invoice itself stays as issued. */
export async function adjustInvoice(ctx: WorkspaceCtx, invoiceId: string, input: unknown): Promise<{ id: string; number: string; repeated: boolean }> {
  assertManage(ctx);
  const d = parse(z.object({ kind: z.enum(["credit", "charge"]), amount: z.string(), reason: reqText(500), requestKey: requestKeySchema }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const inv = await lockManaged(tx, ctx, invoiceId);
      if (d.kind === "credit") await assertNotOwnBenefit(tx, ctx, inv.person_id);
      const a = amountError(d.amount, inv.currency);
      if ("error" in a) throw invalid({ amount: a.error });
      const prior = await one<{ id: string; number: string; invoice_id: string; kind: string; amount_minor: number; reason: string }>(
        tx,
        "select id, number, invoice_id, kind, amount_minor, reason from invoice_adjustments where request_key=$1",
        [d.requestKey],
      );
      if (prior) {
        if (prior.invoice_id !== invoiceId || prior.kind !== d.kind || prior.amount_minor !== a.minor || prior.reason !== d.reason) throw conflict("fees.error.requestReused");
        return { id: prior.id, number: prior.number, repeated: true };
      }
      assertOpenInvoice(inv);
      if (d.kind === "credit" && a.minor > inv.balance_minor) throw invalid({ amount: inv.paid_minor > 0 ? "fees.error.creditAboveBalancePaid" : "fees.error.creditAboveBalance" });
      const number = await nextDocumentNumber(tx, ctx.institution.id, "adjustment");
      const r = await one<{ id: string }>(
        tx,
        "insert into invoice_adjustments (institution_id, number, invoice_id, kind, amount_minor, reason, adjusted_on, request_key, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
        [ctx.institution.id, number, invoiceId, d.kind, a.minor, d.reason, ctx.today, d.requestKey, ctx.user.id],
      );
      await audit(tx, ctx.institution.id, "invoice.adjusted", "invoice", invoiceId, { invoice: inv.number, adjustment: number, kind: d.kind });
      return { id: r!.id, number, repeated: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "request_key")) throw conflict("fees.error.requestReused");
    throw e;
  }
}

/** Void an invoice nothing is paid on. The learner can then be billed for the same plan again. */
export async function voidInvoice(ctx: WorkspaceCtx, invoiceId: string, input: unknown) {
  assertManage(ctx);
  const d = parse(z.object({ reason: reqText(500) }), input);
  await ctxTx(ctx, async (tx) => {
    const inv = await lockManaged(tx, ctx, invoiceId);
    await assertNotOwnBenefit(tx, ctx, inv.person_id);
    if (inv.status === "void") {
      // A retry after a lost response is not an error.
      if (await one(tx, "select 1 from invoices where id=$1 and voided_by=$2 and void_reason=$3", [invoiceId, ctx.user.id, d.reason])) return;
      assertOpenInvoice(inv);
    }
    if (inv.paid_minor > 0) throw conflict("fees.error.voidPaid");
    await tx.query("update invoices set status='void', voided_by=$2, voided_at=now(), void_reason=$3 where id=$1", [invoiceId, ctx.user.id, d.reason]);
    await audit(tx, ctx.institution.id, "invoice.voided", "invoice", invoiceId, { number: inv.number, feePlanId: inv.fee_plan_id });
  });
}

// ───────────── Learner account ─────────────

export type StatementKind = "invoice" | "void" | "charge" | "credit" | "payment" | "reversal";
export interface StatementEntry {
  date: string;
  kind: StatementKind;
  /** Number of the document itself (invoice, adjustment, receipt or reversal). */
  number: string;
  /** What it refers to: the invoice number(s), or the receipt that was reversed. */
  reference: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  /** Signed: positive raises what is owed. */
  amountMinor: number;
  balanceMinor: number;
}
export interface CurrencyStatement {
  currency: string;
  entries: StatementEntry[];
  balanceMinor: number;
  overdueMinor: number;
}

const RANK: Record<StatementKind, number> = { invoice: 0, charge: 1, credit: 2, payment: 3, reversal: 4, void: 5 };

/**
 * Dated statement per currency from the invoices of one learner. Only money applied to those
 * invoices is counted, so the last running balance equals the sum of the invoice balances.
 * Callers check access first.
 */
export async function buildStatement(tx: Queryable, ctx: WorkspaceCtx, invoices: InvoiceBalance[]): Promise<CurrencyStatement[]> {
  const ids = invoices.map((i) => i.id);
  const byId = new Map(invoices.map((i) => [i.id, i]));
  type Raw = Omit<StatementEntry, "balanceMinor"> & { currency: string; at: number };
  const raw: Raw[] = [];
  const meta = await many<{ id: string; created_at: Date; voided_at: Date | null; voided_on: string | null }>(
    tx,
    "select id, created_at, voided_at, (voided_at at time zone $2)::date as voided_on from invoices where id = any($1::uuid[])",
    [ids, ctx.institution.timezone],
  );
  for (const m of meta) {
    const i = byId.get(m.id)!;
    const common = { number: i.number, invoiceId: i.id, paymentId: null, currency: i.currency };
    raw.push({ ...common, kind: "invoice", date: i.issued_on, reference: null, amountMinor: i.total_minor, at: +new Date(m.created_at) });
    if (i.status === "void" && m.voided_at)
      raw.push({ ...common, kind: "void", date: m.voided_on!, reference: null, amountMinor: -sumMinor([i.total_minor, i.charges_minor, -i.credits_minor]), at: +new Date(m.voided_at) });
  }
  const adjustments = await many<{ number: string; invoice_id: string; kind: "credit" | "charge"; amount_minor: number; adjusted_on: string; created_at: Date }>(
    tx,
    "select number, invoice_id, kind, amount_minor, adjusted_on, created_at from invoice_adjustments where invoice_id = any($1::uuid[])",
    [ids],
  );
  for (const a of adjustments) {
    const i = byId.get(a.invoice_id)!;
    raw.push({
      kind: a.kind,
      date: a.adjusted_on,
      number: a.number,
      reference: i.number,
      invoiceId: i.id,
      paymentId: null,
      currency: i.currency,
      amountMinor: a.kind === "credit" ? -a.amount_minor : a.amount_minor,
      at: +new Date(a.created_at),
    });
  }
  const payments = await many<{
    id: string;
    receipt_number: string;
    currency: string;
    received_on: string;
    created_at: Date;
    amount: number;
    invoices: string;
    reversal_number: string | null;
    reversed_on: string | null;
    reversed_at: Date | null;
  }>(
    tx,
    `select p.id, p.receipt_number, p.currency, p.received_on, p.created_at, x.amount, x.invoices, r.number as reversal_number, r.reversed_on, r.created_at as reversed_at
       from (select pa.payment_id, sum(pa.amount_minor)::bigint as amount, string_agg(i.number, ', ' order by i.number) as invoices
               from payment_allocations pa join invoices i on i.id=pa.invoice_id where pa.invoice_id = any($1::uuid[]) group by pa.payment_id) x
       join payments p on p.id=x.payment_id left join payment_reversals r on r.payment_id=p.id`,
    [ids],
  );
  for (const p of payments) {
    const common = { invoiceId: null, paymentId: p.id, currency: p.currency };
    raw.push({ ...common, kind: "payment", date: p.received_on, number: p.receipt_number, reference: p.invoices, amountMinor: -p.amount, at: +new Date(p.created_at) });
    if (p.reversal_number) raw.push({ ...common, kind: "reversal", date: p.reversed_on!, number: p.reversal_number, reference: p.receipt_number, amountMinor: p.amount, at: +new Date(p.reversed_at!) });
  }
  raw.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.at - b.at || RANK[a.kind] - RANK[b.kind] || (a.number < b.number ? -1 : 1)));
  return [...new Set(invoices.map((i) => i.currency))].sort().map((currency) => {
    let balance = 0;
    const entries: StatementEntry[] = [];
    for (const { currency: c, at: _at, ...e } of raw) {
      if (c !== currency) continue;
      balance = sumMinor([balance, e.amountMinor]);
      entries.push({ ...e, balanceMinor: balance });
    }
    const mine = invoices.filter((i) => i.currency === currency);
    return { currency, entries, balanceMinor: sumMinor(mine.map((i) => i.balance_minor)), overdueMinor: sumMinor(mine.map((i) => i.overdue_minor)) };
  });
}

export interface LearnerAccount {
  student: BillingStudent;
  invoices: InvoiceBalance[];
  statement: CurrencyStatement[];
  awards: AwardRow[];
  canManage: boolean;
}

export async function getLearnerAccount(ctx: WorkspaceCtx, personId: string): Promise<LearnerAccount> {
  assertView(ctx);
  if (!isUuid(personId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const student = await billingStudent(tx, ctx, personId);
    const invoices = await invoiceBalances(tx, ctx, "i.person_id=$1", [personId]);
    const awards = await many<Omit<AwardRow, "state">>(tx, `${AWARD_SQL} where a.person_id=$1 order by a.start_date desc, a.created_at desc`, [personId]);
    return {
      student,
      invoices,
      statement: await buildStatement(tx, ctx, invoices),
      awards: awards.map((a) => withAwardState(ctx, a)),
      canManage: inCampusScope(ctx, "fees.manage", student.campus_id),
    };
  });
}

// ───────────── Overview and export ─────────────

export const AGE_BUCKETS = ["notDue", "d30", "d60", "d90", "over90"] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];
export interface CurrencyOverview {
  currency: string;
  /** Issued totals plus extra charges minus credits. */
  invoicedMinor: number;
  receivedMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  openInvoices: number;
  /** Adds up to the outstanding amount. */
  ageing: Record<AgeBucket, number>;
  largest: { personId: string; name: string; studentNumber: string; overdueMinor: number; oldestDue: string }[];
}

/** The date of the oldest amount that payments and credits don't cover yet. */
function oldestUnpaid(i: InvoiceBalance, charges: { date: string; amountMinor: number }[]): string | null {
  const dues = [...i.installments.map((s) => ({ date: s.dueDate, amountMinor: s.amountMinor })), ...charges].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let cover = i.paid_minor + i.credits_minor;
  for (const d of dues) {
    cover -= d.amountMinor;
    if (cover < 0) return d.date;
  }
  return null;
}

function bucketOf(oldest: string, today: string): AgeBucket {
  // Extra charges are due the day they are added, so a same-day one counts as one day.
  const days = Math.max(1, daysBetween(oldest, today));
  return days <= 30 ? "d30" : days <= 60 ? "d60" : days <= 90 ? "d90" : "over90";
}

async function issuedWithAge(tx: Queryable, ctx: WorkspaceCtx) {
  const issued = await invoiceBalances(tx, ctx, `i.status='issued' and ${inScope(1)}`, [financeScope(ctx)]);
  const charges = new Map<string, { date: string; amountMinor: number }[]>();
  const withCharges = issued.filter((i) => i.charges_minor > 0).map((i) => i.id);
  if (withCharges.length) {
    const rows = await many<{ invoice_id: string; adjusted_on: string; amount_minor: number }>(
      tx,
      "select invoice_id, adjusted_on, amount_minor from invoice_adjustments where kind='charge' and invoice_id = any($1::uuid[])",
      [withCharges],
    );
    for (const c of rows) charges.set(c.invoice_id, [...(charges.get(c.invoice_id) ?? []), { date: c.adjusted_on, amountMinor: c.amount_minor }]);
  }
  return issued.map((i) => ({ ...i, oldest: i.balance_minor > 0 ? oldestUnpaid(i, charges.get(i.id) ?? []) : null }));
}

/** Learners' billing details as they are now, not as they were on old invoices. */
async function currentStudents(tx: Queryable, ids: string[]): Promise<Map<string, BillingStudent>> {
  if (!ids.length) return new Map();
  return new Map((await many<BillingStudent>(tx, `${STUDENT_SQL} where sp.person_id = any($1::uuid[])`, [[...new Set(ids)]])).map((s) => [s.person_id, s]));
}

/** Totals are kept per currency and never added together. */
export async function financeOverview(ctx: WorkspaceCtx, top = 5): Promise<CurrencyOverview[]> {
  assertView(ctx);
  return ctxTx(ctx, async (tx) => {
    const rows = await issuedWithAge(tx, ctx);
    const out = [...new Set(rows.map((r) => r.currency))].sort().map((currency): CurrencyOverview => {
      const mine = rows.filter((r) => r.currency === currency);
      const ageing: Record<AgeBucket, number> = { notDue: 0, d30: 0, d60: 0, d90: 0, over90: 0 };
      const people = new Map<string, CurrencyOverview["largest"][number]>();
      for (const r of mine) {
        ageing.notDue = sumMinor([ageing.notDue, r.balance_minor, -r.overdue_minor]);
        if (r.overdue_minor <= 0) continue;
        const oldest = r.oldest ?? ctx.today;
        const bucket = bucketOf(oldest, ctx.today);
        ageing[bucket] = sumMinor([ageing[bucket], r.overdue_minor]);
        const p = people.get(r.person_id) ?? { personId: r.person_id, name: r.student_name, studentNumber: r.student_number, overdueMinor: 0, oldestDue: oldest };
        people.set(r.person_id, { ...p, overdueMinor: sumMinor([p.overdueMinor, r.overdue_minor]), oldestDue: oldest < p.oldestDue ? oldest : p.oldestDue });
      }
      return {
        currency,
        invoicedMinor: sumMinor(mine.flatMap((r) => [r.total_minor, r.charges_minor, -r.credits_minor])),
        receivedMinor: sumMinor(mine.map((r) => r.paid_minor)),
        outstandingMinor: sumMinor(mine.map((r) => r.balance_minor)),
        overdueMinor: sumMinor(mine.map((r) => r.overdue_minor)),
        openInvoices: mine.filter((r) => r.balance_minor > 0).length,
        ageing,
        largest: [...people.values()].sort((a, b) => b.overdueMinor - a.overdueMinor || (a.oldestDue < b.oldestDue ? -1 : 1)).slice(0, top),
      };
    });
    const now = await currentStudents(
      tx,
      out.flatMap((o) => o.largest.map((l) => l.personId)),
    );
    return out.map((o) => ({ ...o, largest: o.largest.map((l) => ({ ...l, name: now.get(l.personId)?.display_name ?? l.name, studentNumber: now.get(l.personId)?.student_number ?? l.studentNumber })) }));
  });
}

/** One row per invoice with a balance. Plain decimals with the currency in its own column. */
export async function outstandingCsv(ctx: WorkspaceCtx): Promise<{ filename: string; csv: string }> {
  assertView(ctx);
  return ctxTx(ctx, async (tx) => {
    const rows = (await issuedWithAge(tx, ctx)).filter((r) => r.balance_minor > 0);
    const people = await currentStudents(
      tx,
      rows.map((r) => r.person_id),
    );
    rows.sort((a, b) => (a.currency !== b.currency ? (a.currency < b.currency ? -1 : 1) : b.overdue_minor - a.overdue_minor || (a.number < b.number ? -1 : 1)));
    await audit(tx, ctx.institution.id, "export.outstanding_balances", null, null, { rows: rows.length });
    const header = ["student_number", "student_name", "campus", "invoice_number", "description", "issued_on", "oldest_unpaid_due", "currency", "invoiced", "paid", "balance", "overdue"];
    const body = rows.map((r) => {
      const s = people.get(r.person_id)!;
      const dec = (n: number) => minorToDecimal(n, r.currency);
      return [
        s.student_number,
        s.display_name,
        s.campus_name,
        r.number,
        r.description,
        r.issued_on,
        r.oldest,
        r.currency,
        dec(sumMinor([r.total_minor, r.charges_minor, -r.credits_minor])),
        dec(r.paid_minor),
        dec(r.balance_minor),
        dec(r.overdue_minor),
      ];
    });
    return { filename: `outstanding-${ctx.institution.slug}-${ctx.today}.csv`, csv: toCsv(header, body) };
  });
}

export type { BillingStudent, InvoiceBalance };
