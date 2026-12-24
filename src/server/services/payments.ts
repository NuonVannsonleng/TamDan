// Payments, receipts, reversals and reconciliation (phase 3). TamDan records money the institution
// received elsewhere (cash desk, bank); nothing here moves money.
// - Each payment is its own receipt. The snapshot keeps what the receipt shows, so a reprint is
//   always the same document. Payments, allocations, reversals and reconciliations are never edited.
// - Every write locks the learner's invoices before it reads a balance, and replays the first result
//   for a repeated request key.
// - Access follows the learner's campus; reconciliation follows the campus where a payment was recorded.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, can, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { toCsv } from "@/lib/csv";
import { addDays, isIsoDate, isoWeekday } from "@/lib/dates";
import { minorToDecimal, parseMoney, sumMinor } from "@/lib/money";
import { audit } from "./audit";
import { billingStudent, feeAccess, financeScope, invoiceBalances, lockInvoices, nextDocumentNumber, type BillingStudent, type InvoiceBalance } from "./finance-core";

export const PAYMENT_METHODS = ["cash", "bank_transfer", "card_terminal", "mobile_wallet", "cheque", "khqr", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** What a person may enter. "khqr" is recorded only after the bank has confirmed it (online-payments.ts). */
export const MANUAL_METHODS = PAYMENT_METHODS.filter((m) => m !== "khqr");
/** Methods that can't be traced later without a reference. */
export const REFERENCE_REQUIRED: readonly PaymentMethod[] = ["bank_transfer", "cheque"];

const uuid = z.string().uuid();
const isUuid = (s: unknown): s is string => uuid.safeParse(s).success;
/** A calendar date that exists: 2026-02-31 is refused instead of shifting to March. */
function realDate(s: string): boolean {
  return isIsoDate(s) && addDays(s, 0) === s;
}
const date = z.string().trim().refine(realDate, "v.date");
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "v.invalid")
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
const requestKey = z.string().trim().min(8, "v.invalid").max(100, "v.invalid");
const currencyCode = z.string().trim().regex(/^[A-Z]{3}$/, "v.currency");

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

const likeTerm = (q: string) => `%${q.trim().normalize("NFC").toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;

function assertFinance(ctx: WorkspaceCtx, ...perms: Parameters<typeof can>[1][]) {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
  for (const p of perms) assertCan(ctx, p);
}

/** The billing view of a learner, only where the caller holds this finance permission too. */
async function studentFor(tx: Queryable, ctx: WorkspaceCtx, permission: "payments.record" | "payments.reverse", personId: string): Promise<BillingStudent> {
  const s = await billingStudent(tx, ctx, personId);
  if (!inCampusScope(ctx, permission, s.campus_id)) throw notFound();
  return s;
}

// ───────────── Finding a learner and their open invoices ─────────────

/** Look a learner up by name or number. Returns billing details only (spec section 4). */
export async function findBillingStudents(ctx: WorkspaceCtx, q: string): Promise<BillingStudent[]> {
  assertFinance(ctx, "payments.record");
  if (q.trim().length < 2) return [];
  return ctxTx(ctx, (tx) =>
    many<BillingStudent>(
      tx,
      `select sp.person_id, sp.student_number, p.display_name, p.local_name, sp.campus_id, c.name as campus_name, sp.status
         from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id
        where ($1::uuid[] is null or sp.campus_id = any($1)) and ($2::uuid[] is null or sp.campus_id = any($2))
          and (lower(p.display_name) like $3 or lower(coalesce(p.local_name,'')) like $3 or lower(coalesce(p.latin_name,'')) like $3 or lower(sp.student_number) like $3)
        order by p.display_name, sp.student_number limit 20`,
      [financeScope(ctx), campusScope(ctx, "payments.record"), likeTerm(q)],
    ),
  );
}

export interface OpenCurrency {
  currency: string;
  balanceMinor: number;
  overdueMinor: number;
  invoices: InvoiceBalance[];
}

const byDue = (a: InvoiceBalance, b: InvoiceBalance) =>
  (a.next_due ?? a.issued_on).localeCompare(b.next_due ?? b.issued_on) || a.issued_on.localeCompare(b.issued_on) || a.number.localeCompare(b.number);

function perCurrency(invoices: InvoiceBalance[]): OpenCurrency[] {
  const map = new Map<string, InvoiceBalance[]>();
  for (const i of invoices) if (i.balance_minor > 0) map.set(i.currency, [...(map.get(i.currency) ?? []), i]);
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, list]) => ({
      currency,
      balanceMinor: sumMinor(list.map((i) => i.balance_minor)),
      overdueMinor: sumMinor(list.map((i) => i.overdue_minor)),
      invoices: [...list].sort(byDue),
    }));
}

/** Invoices with something left to pay, oldest due first, grouped by currency (never added together). */
export async function openInvoices(ctx: WorkspaceCtx, personId: string): Promise<{ student: BillingStudent; currencies: OpenCurrency[] }> {
  assertFinance(ctx, "payments.record");
  if (!isUuid(personId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const student = await studentFor(tx, ctx, "payments.record", personId);
    const rows = await invoiceBalances(tx, ctx, "i.person_id=$1 and i.status='issued'", [personId]);
    return { student, currencies: perCurrency(rows) };
  });
}

/** The learner an invoice belongs to, for links that carry only the invoice. */
export async function invoiceLearner(ctx: WorkspaceCtx, invoiceId: string): Promise<string> {
  assertFinance(ctx, "payments.record");
  if (!isUuid(invoiceId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const i = await one<{ person_id: string }>(tx, "select person_id from invoices where id=$1", [invoiceId]);
    if (!i) throw notFound();
    return (await studentFor(tx, ctx, "payments.record", i.person_id)).person_id;
  });
}

// ───────────── Recording a payment ─────────────

export interface SnapshotInvoice {
  invoiceId: string;
  number: string;
  description: string;
  /** After later credits and extra charges. */
  totalMinor: number;
  paidBeforeMinor: number;
  thisPaymentMinor: number;
  balanceAfterMinor: number;
}
export interface PaymentSnapshot {
  version: 1;
  institutionName: string;
  learnerName: string;
  learnerLocalName: string | null;
  learnerNumber: string;
  payerName: string | null;
  method: PaymentMethod;
  reference: string | null;
  cashierName: string;
  receivedOn: string;
  currency: string;
  amountMinor: number;
  invoices: SnapshotInvoice[];
  /** Everything the learner still owes in this currency, after this payment. */
  remainingMinor: number;
  receiptNote: string | null;
}

const paymentSchema = z.object({
  personId: uuid,
  currency: currencyCode,
  amount: z.string().trim().min(1, "v.required").max(40, "payments.error.amount"),
  method: z.enum(PAYMENT_METHODS, "v.required").refine((m) => m !== "khqr", "v.required"),
  receivedOn: date,
  payerName: text(200),
  reference: text(120),
  note: text(500),
  allocations: z.array(z.object({ invoiceId: uuid, amount: z.string().max(40, "payments.error.amount") })).max(200),
  requestKey,
});

export interface ParsedPayment {
  personId: string;
  currency: string;
  amountMinor: number;
  method: PaymentMethod;
  receivedOn: string;
  payerName: string | null;
  reference: string | null;
  note: string | null;
  allocations: { invoiceId: string; amountMinor: number }[];
  requestKey: string;
}

/** Validate the form. Amounts become minor units here, once. */
export function parsePayment(ctx: WorkspaceCtx, input: unknown): ParsedPayment {
  const d = parse(paymentSchema, input);
  const fields: Record<string, string> = {};
  const amountMinor = parseMoney(d.amount, d.currency);
  if (amountMinor === null || amountMinor <= 0) fields.amount = "payments.error.amount";
  if (d.receivedOn > ctx.today) fields.receivedOn = "payments.error.futureDate";
  if (!d.reference && REFERENCE_REQUIRED.includes(d.method)) fields.reference = "payments.error.referenceRequired";
  const allocations = new Map<string, number>();
  for (const a of d.allocations) {
    const v = a.amount.trim() === "" ? 0 : parseMoney(a.amount, d.currency);
    if (v === null) fields[`allocations.${a.invoiceId}`] = "payments.error.amount";
    else if (allocations.has(a.invoiceId)) fields[`allocations.${a.invoiceId}`] = "v.invalid";
    else if (v > 0) allocations.set(a.invoiceId, v);
  }
  if (Object.keys(fields).length) throw invalid(fields);
  if (!allocations.size) throw invalid({ allocations: "payments.error.noInvoice" }, "payments.error.noInvoice");
  return {
    personId: d.personId,
    currency: d.currency,
    amountMinor: amountMinor!,
    method: d.method,
    receivedOn: d.receivedOn,
    payerName: d.payerName,
    reference: d.reference,
    note: d.note,
    allocations: [...allocations].map(([invoiceId, minor]) => ({ invoiceId, amountMinor: minor })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)),
    requestKey: d.requestKey,
  };
}

/**
 * Lock the learner's invoices in this currency, check the split against current balances and work
 * out what the receipt will say.
 */
async function settle(tx: Queryable, ctx: WorkspaceCtx, d: ParsedPayment) {
  const student = await studentFor(tx, ctx, "payments.record", d.personId);
  const issued = await many<{ id: string }>(tx, "select id from invoices where institution_id=$1 and person_id=$2 and currency=$3 and status='issued'", [
    ctx.institution.id,
    d.personId,
    d.currency,
  ]);
  const locked = await lockInvoices(tx, ctx, [...issued.map((i) => i.id), ...d.allocations.map((a) => a.invoiceId)]);
  for (const a of d.allocations) {
    const inv = locked.get(a.invoiceId)!;
    if (inv.person_id !== d.personId) throw notFound();
    if (inv.currency !== d.currency) throw invalid({ allocations: "payments.error.currencyMixed" }, "payments.error.currencyMixed");
    if (inv.status === "void") throw conflict("payments.error.invoiceVoid");
  }
  const owedBefore = sumMinor([...locked.values()].map((i) => Math.max(i.balance_minor, 0)));
  if (d.amountMinor > owedBefore) throw invalid({ amount: "payments.error.overpayTotal" }, "payments.error.overpayTotal");
  const over = d.allocations.filter((a) => a.amountMinor > locked.get(a.invoiceId)!.balance_minor);
  if (over.length) throw invalid(Object.fromEntries(over.map((a) => [`allocations.${a.invoiceId}`, "payments.error.overpay"])), "payments.error.overpay");
  if (sumMinor(d.allocations.map((a) => a.amountMinor)) !== d.amountMinor) throw invalid({ allocations: "payments.error.splitMismatch" }, "payments.error.splitMismatch");
  const invoices: SnapshotInvoice[] = d.allocations
    .map((a) => ({ inv: locked.get(a.invoiceId)!, amount: a.amountMinor }))
    .sort((a, b) => byDue(a.inv, b.inv))
    .map(({ inv, amount }) => ({
      invoiceId: inv.id,
      number: inv.number,
      description: inv.description,
      totalMinor: sumMinor([inv.total_minor, inv.charges_minor, -inv.credits_minor]),
      paidBeforeMinor: inv.paid_minor,
      thisPaymentMinor: amount,
      balanceAfterMinor: sumMinor([inv.balance_minor, -amount]),
    }));
  return { student, invoices, remainingMinor: sumMinor([owedBefore, -d.amountMinor]) };
}

export interface DuplicateHint {
  paymentId: string;
  receiptNumber: string;
  receivedOn: string;
  reason: "amount" | "reference";
}

/** Earlier payments of this learner that look like the same money. Reversed ones don't count. */
async function duplicates(tx: Queryable, ctx: WorkspaceCtx, d: ParsedPayment): Promise<DuplicateHint[]> {
  const rows = await many<{ id: string; receipt_number: string; received_on: string; same_ref: boolean }>(
    tx,
    `select p.id, p.receipt_number, p.received_on, ($7::text is not null and lower(p.reference) = lower($7)) is true as same_ref
       from payments p
      where p.institution_id=$1 and p.person_id=$2
        and not exists (select 1 from payment_reversals r where r.institution_id=p.institution_id and r.payment_id=p.id)
        and ((p.currency=$3 and p.amount_minor=$4 and p.method=$5 and p.received_on=$6) or ($7::text is not null and lower(p.reference) = lower($7)))
      order by p.created_at desc limit 5`,
    [ctx.institution.id, d.personId, d.currency, d.amountMinor, d.method, d.receivedOn, d.reference],
  );
  return rows.map((r) => ({ paymentId: r.id, receiptNumber: r.receipt_number, receivedOn: r.received_on, reason: r.same_ref ? "reference" : "amount" }));
}

export interface PaymentPreview {
  learnerName: string;
  learnerNumber: string;
  currency: string;
  amountMinor: number;
  method: PaymentMethod;
  invoices: SnapshotInvoice[];
  remainingMinor: number;
  duplicates: DuplicateHint[];
}

/** Everything the confirmation step states, computed by the server. Writes nothing. */
export async function previewPayment(ctx: WorkspaceCtx, input: unknown): Promise<PaymentPreview> {
  assertFinance(ctx, "payments.record");
  const d = parsePayment(ctx, input);
  return ctxTx(ctx, async (tx) => {
    // After a lost response the payment may exist already: say so instead of "nothing is owed".
    const prior = await replayPayment(tx, ctx, d);
    if (prior) throw conflict("payments.error.alreadyRecorded", { paymentId: prior.id });
    const s = await settle(tx, ctx, d);
    return {
      learnerName: s.student.display_name,
      learnerNumber: s.student.student_number,
      currency: d.currency,
      amountMinor: d.amountMinor,
      method: d.method,
      invoices: s.invoices,
      remainingMinor: s.remainingMinor,
      duplicates: await duplicates(tx, ctx, d),
    };
  });
}

export interface RecordedPayment {
  id: string;
  receiptNumber: string;
  replayed: boolean;
}

/** The payment already written for this request key. The same key with other content is a conflict. */
async function replayPayment(tx: Queryable, ctx: WorkspaceCtx, d: ParsedPayment): Promise<RecordedPayment | null> {
  const p = await one<{
    id: string;
    receipt_number: string;
    person_id: string;
    currency: string;
    amount_minor: number;
    method: string;
    reference: string | null;
    payer_name: string | null;
    received_on: string;
    note: string | null;
    recorded_by: string;
  }>(
    tx,
    `select id, receipt_number, person_id, currency, amount_minor, method, reference, payer_name, received_on, note, recorded_by
       from payments where institution_id=$1 and request_key=$2`,
    [ctx.institution.id, d.requestKey],
  );
  if (!p) return null;
  if (p.recorded_by !== ctx.user.id) throw conflict("payments.error.keyReused");
  const lines = await many<{ invoice_id: string; amount_minor: number }>(tx, "select invoice_id, amount_minor from payment_allocations where institution_id=$1 and payment_id=$2", [
    ctx.institution.id,
    p.id,
  ]);
  const wanted = new Map(d.allocations.map((a) => [a.invoiceId, a.amountMinor]));
  const same =
    p.person_id === d.personId &&
    p.currency === d.currency &&
    p.amount_minor === d.amountMinor &&
    p.method === d.method &&
    p.reference === d.reference &&
    p.payer_name === d.payerName &&
    p.received_on === d.receivedOn &&
    p.note === d.note &&
    lines.length === wanted.size &&
    lines.every((l) => wanted.get(l.invoice_id) === l.amount_minor);
  if (!same) throw conflict("payments.error.keyReused", { paymentId: p.id });
  return { id: p.id, receiptNumber: p.receipt_number, replayed: true };
}

/** Write a checked payment inside the caller's transaction (used by recordPayment and the demo seed). */
export async function recordPaymentTx(tx: Queryable, ctx: WorkspaceCtx, d: ParsedPayment): Promise<RecordedPayment> {
  const prior = await replayPayment(tx, ctx, d);
  if (prior) return prior;
  let s: Awaited<ReturnType<typeof settle>>;
  try {
    s = await settle(tx, ctx, d);
  } catch (e) {
    // The first of two identical requests may have finished while this one waited for the lock.
    const late = e instanceof AppError ? await replayPayment(tx, ctx, d) : null;
    if (late) return late;
    throw e;
  }
  const late = await replayPayment(tx, ctx, d);
  if (late) return late;
  const inst = ctx.institution.id;
  const settings = await one<{ receipt_note: string | null }>(tx, "select receipt_note from finance_settings where institution_id=$1", [inst]);
  const receiptNumber = await nextDocumentNumber(tx, inst, "receipt");
  const snapshot: PaymentSnapshot = {
    version: 1,
    institutionName: ctx.institution.name,
    learnerName: s.student.display_name,
    learnerLocalName: s.student.local_name,
    learnerNumber: s.student.student_number,
    payerName: d.payerName,
    method: d.method,
    reference: d.reference,
    cashierName: ctx.user.displayName,
    receivedOn: d.receivedOn,
    currency: d.currency,
    amountMinor: d.amountMinor,
    invoices: s.invoices,
    remainingMinor: s.remainingMinor,
    receiptNote: settings?.receipt_note ?? null,
  };
  const p = await one<{ id: string }>(
    tx,
    `insert into payments (institution_id, receipt_number, person_id, campus_id, currency, amount_minor, method, reference, payer_name, received_on, note, snapshot, request_key, recorded_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [
      inst,
      receiptNumber,
      d.personId,
      s.student.campus_id,
      d.currency,
      d.amountMinor,
      d.method,
      d.reference,
      d.payerName,
      d.receivedOn,
      d.note,
      JSON.stringify(snapshot),
      d.requestKey,
      ctx.user.id,
    ],
  );
  for (const a of d.allocations)
    await tx.query("insert into payment_allocations (institution_id, payment_id, invoice_id, person_id, currency, amount_minor) values ($1,$2,$3,$4,$5,$6)", [
      inst,
      p!.id,
      a.invoiceId,
      d.personId,
      d.currency,
      a.amountMinor,
    ]);
  await audit(tx, inst, "payment.recorded", "payment", p!.id, { receiptNumber, method: d.method, invoiceIds: d.allocations.map((a) => a.invoiceId) }, ctx.user.id);
  return { id: p!.id, receiptNumber, replayed: false };
}

export async function recordPayment(ctx: WorkspaceCtx, input: unknown): Promise<RecordedPayment> {
  assertFinance(ctx, "payments.record");
  const d = parsePayment(ctx, input);
  try {
    return await ctxTx(ctx, (tx) => recordPaymentTx(tx, ctx, d));
  } catch (e) {
    if (isUniqueViolation(e, "payments_institution_id_request_key_key")) {
      const r = await ctxTx(ctx, (tx) => replayPayment(tx, ctx, d));
      if (r) return r;
    }
    throw e;
  }
}

// ───────────── Receipt ─────────────

export interface Receipt {
  id: string;
  receiptNumber: string;
  personId: string;
  access: "staff" | "self" | "guardian";
  snapshot: PaymentSnapshot;
  recordedAt: Date;
  /** Internal note: staff only. */
  note: string | null;
  /** `reason` is for staff only. */
  reversal: { number: string; reversedOn: string; reason: string | null } | null;
  canReverse: boolean;
}

/** A receipt, exactly as issued. Anyone without access gets "not found". */
export async function getReceipt(ctx: WorkspaceCtx, paymentId: string): Promise<Receipt> {
  assertModule(ctx, "fees");
  if (!isUuid(paymentId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const p = await one<{
      id: string;
      receipt_number: string;
      person_id: string;
      snapshot: PaymentSnapshot;
      note: string | null;
      created_at: Date;
      reversal_number: string | null;
      reversed_on: string | null;
      reversal_reason: string | null;
      student_campus: string;
    }>(
      tx,
      `select p.id, p.receipt_number, p.person_id, p.snapshot, p.note, p.created_at, r.number as reversal_number, r.reversed_on,
              r.reason as reversal_reason, sp.campus_id as student_campus
         from payments p join student_profiles sp on sp.person_id=p.person_id left join payment_reversals r on r.payment_id=p.id where p.id=$1`,
      [paymentId],
    );
    const access = p ? await feeAccess(tx, ctx, p.person_id) : null;
    if (!p || !access) throw notFound();
    const staff = access === "staff";
    return {
      id: p.id,
      receiptNumber: p.receipt_number,
      personId: p.person_id,
      access,
      snapshot: p.snapshot,
      recordedAt: p.created_at,
      note: staff ? p.note : null,
      reversal: p.reversal_number ? { number: p.reversal_number, reversedOn: p.reversed_on!, reason: staff ? p.reversal_reason : null } : null,
      canReverse: staff && !p.reversal_number && inCampusScope(ctx, "payments.reverse", p.student_campus),
    };
  });
}

// ───────────── Reversal ─────────────

const reasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "v.required")
    .max(500, "v.invalid")
    .transform((v) => v.normalize("NFC")),
});

/** The stored reversal of a payment when it is this request again; a conflict when it isn't. */
async function replayReversal(tx: Queryable, ctx: WorkspaceCtx, paymentId: string, reason: string): Promise<{ number: string; replayed: boolean } | null> {
  const r = await one<{ number: string; reason: string; reversed_by: string }>(tx, "select number, reason, reversed_by from payment_reversals where payment_id=$1", [paymentId]);
  if (!r) return null;
  if (r.reversed_by !== ctx.user.id || r.reason !== reason) throw conflict("payments.error.alreadyReversed");
  return { number: r.number, replayed: true };
}

/** Reverse inside the caller's transaction (used by reversePayment and the demo seed). */
export async function reversePaymentTx(tx: Queryable, ctx: WorkspaceCtx, paymentId: string, reason: string): Promise<{ number: string; replayed: boolean }> {
  const p = await one<{ person_id: string; receipt_number: string }>(tx, "select person_id, receipt_number from payments where id=$1", [paymentId]);
  if (!p) throw notFound();
  await studentFor(tx, ctx, "payments.reverse", p.person_id);
  const lines = await many<{ invoice_id: string }>(tx, "select invoice_id from payment_allocations where payment_id=$1", [paymentId]);
  await lockInvoices(
    tx,
    ctx,
    lines.map((l) => l.invoice_id),
  );
  const prior = await replayReversal(tx, ctx, paymentId, reason);
  if (prior) return prior;
  const number = await nextDocumentNumber(tx, ctx.institution.id, "reversal");
  await tx.query("insert into payment_reversals (institution_id, number, payment_id, reason, reversed_on, reversed_by) values ($1,$2,$3,$4,$5,$6)", [
    ctx.institution.id,
    number,
    paymentId,
    reason,
    ctx.today,
    ctx.user.id,
  ]);
  await audit(tx, ctx.institution.id, "payment.reversed", "payment", paymentId, { reversalNumber: number, receiptNumber: p.receipt_number }, ctx.user.id);
  return { number, replayed: false };
}

/**
 * Reverse a whole payment, once. The payment, its receipt and its allocations stay on record and
 * the balance returns to the invoices. A retry by the same person with the same reason returns the
 * first result.
 */
export async function reversePayment(ctx: WorkspaceCtx, paymentId: string, input: unknown): Promise<{ number: string; replayed: boolean }> {
  assertFinance(ctx, "payments.reverse");
  if (!isUuid(paymentId)) throw notFound();
  const { reason } = parse(reasonSchema, input);
  try {
    return await ctxTx(ctx, (tx) => reversePaymentTx(tx, ctx, paymentId, reason));
  } catch (e) {
    if (isUniqueViolation(e, "payment_reversals_institution_id_payment_id_key")) {
      const r = await ctxTx(ctx, (tx) => replayReversal(tx, ctx, paymentId, reason));
      if (r) return r;
    }
    throw e;
  }
}

// ───────────── Payments list and export ─────────────

const listSchema = z
  .object({
    from: date,
    to: date,
    method: z.enum(PAYMENT_METHODS).optional(),
    state: z.enum(["active", "reversed"]).optional(),
    q: z.string().trim().max(100).optional(),
    page: z.number().int().min(1).optional(),
  })
  .refine((f) => f.from <= f.to, { message: "v.dateOrder", path: ["to"] });

export interface PaymentFilters {
  from: string;
  to: string;
  method?: string;
  state?: string;
  q?: string;
  page?: number;
}
export interface PaymentRow {
  id: string;
  receipt_number: string;
  received_on: string;
  person_id: string;
  learner_name: string;
  student_number: string;
  payer_name: string | null;
  method: PaymentMethod;
  reference: string | null;
  currency: string;
  amount_minor: number;
  invoice_numbers: string[];
  reversal_number: string | null;
  reversed_on: string | null;
  reconciled: boolean;
}
export interface MethodTotal {
  currency: string;
  method: PaymentMethod;
  payments: number;
  received_minor: number;
  reversals: number;
  reversed_minor: number;
}

const LIST_FROM = `
    from payments p join student_profiles sp on sp.person_id=p.person_id join people pe on pe.id=p.person_id
    left join payment_reversals r on r.payment_id=p.id
   where ($1::uuid[] is null or sp.campus_id = any($1)) and p.received_on between $2 and $3 and ($4::text is null or p.method=$4)
     and ($5::text is null or ($5='reversed') = (r.id is not null))
     and ($6::text is null or lower(p.receipt_number) like $6 or lower(pe.display_name) like $6 or lower(coalesce(pe.local_name,'')) like $6
          or lower(coalesce(pe.latin_name,'')) like $6 or lower(sp.student_number) like $6)`;
const LIST_COLUMNS = `
  select p.id, p.receipt_number, p.received_on, p.person_id, pe.display_name as learner_name, sp.student_number, p.payer_name, p.method, p.reference,
         p.currency, p.amount_minor, r.number as reversal_number, r.reversed_on,
         coalesce((select array_agg(i.number order by i.number) from payment_allocations a join invoices i on i.id=a.invoice_id where a.payment_id=p.id), '{}') as invoice_numbers,
         exists (select 1 from reconciliation_items ri where ri.payment_id=p.id) as reconciled`;

function listParams(ctx: WorkspaceCtx, f: PaymentFilters) {
  const d = parse(listSchema, { ...f, method: f.method || undefined, state: f.state || undefined, q: f.q || undefined });
  return { d, params: [financeScope(ctx), d.from, d.to, d.method ?? null, d.state ?? null, d.q ? likeTerm(d.q) : null] };
}

export const PAYMENTS_PAGE = 50;

export async function listPayments(ctx: WorkspaceCtx, f: PaymentFilters): Promise<{ rows: PaymentRow[]; total: number; page: number; totals: MethodTotal[] }> {
  assertFinance(ctx);
  const { d, params } = listParams(ctx, f);
  const page = d.page ?? 1;
  return ctxTx(ctx, async (tx) => {
    const totals = await many<MethodTotal>(
      tx,
      `select p.currency, p.method, count(*)::int as payments, sum(p.amount_minor)::bigint as received_minor,
              count(r.id)::int as reversals, coalesce(sum(p.amount_minor) filter (where r.id is not null), 0)::bigint as reversed_minor
       ${LIST_FROM} group by p.currency, p.method order by p.currency, p.method`,
      params,
    );
    const rows = await many<PaymentRow>(
      tx,
      `${LIST_COLUMNS} ${LIST_FROM} order by p.received_on desc, p.created_at desc, p.id limit ${PAYMENTS_PAGE} offset ${(page - 1) * PAYMENTS_PAGE}`,
      params,
    );
    return { rows, total: totals.reduce((n, r) => n + r.payments, 0), page, totals };
  });
}

export interface MoneyWeek {
  from: string;
  to: string;
  minor: number;
  payments: number;
}

/** What came in per week (Monday to Sunday), without reversed payments. The last week is the current one. */
export async function receivedByWeek(ctx: WorkspaceCtx, weeks = 8): Promise<{ currency: string; weeks: MoneyWeek[] }[]> {
  assertFinance(ctx);
  const monday = addDays(ctx.today, 1 - isoWeekday(ctx.today));
  const starts = Array.from({ length: weeks }, (_, i) => addDays(monday, (i - weeks + 1) * 7));
  return ctxTx(ctx, async (tx) => {
    const rows = await many<{ currency: string; week: string; minor: number; payments: number }>(
      tx,
      `select p.currency, date_trunc('week', p.received_on)::date::text as week, sum(p.amount_minor)::bigint as minor, count(*)::int as payments
       ${LIST_FROM} and r.id is null group by 1, 2 order by 1`,
      [financeScope(ctx), starts[0], ctx.today, null, null, null],
    );
    return [...new Set(rows.map((r) => r.currency))].map((currency) => ({
      currency,
      weeks: starts.map((from) => {
        const r = rows.find((x) => x.currency === currency && x.week === from);
        return { from, to: addDays(from, 6), minor: r?.minor ?? 0, payments: r?.payments ?? 0 };
      }),
    }));
  });
}

const CSV_COLUMNS = [
  "receipt_number",
  "received_on",
  "student_number",
  "learner_name",
  "payer_name",
  "method",
  "reference",
  "invoices",
  "currency",
  "amount",
  "status",
  "reversal_number",
  "reversed_on",
  "reversed_amount",
];

/** One line per payment; a reversal has its own columns. Amounts are plain decimals next to a currency column. */
export async function paymentsCsv(ctx: WorkspaceCtx, f: PaymentFilters): Promise<{ filename: string; csv: string }> {
  assertFinance(ctx);
  const { d, params } = listParams(ctx, f);
  const rows = await ctxTx(ctx, async (tx) => {
    const list = await many<PaymentRow>(tx, `${LIST_COLUMNS} ${LIST_FROM} order by p.received_on, p.created_at, p.id`, params);
    await audit(tx, ctx.institution.id, "export.payments", null, null, {
      from: d.from,
      to: d.to,
      method: d.method ?? null,
      state: d.state ?? null,
      searched: !!d.q,
      rows: list.length,
    });
    return list;
  });
  return {
    filename: `payments-${d.from}-to-${d.to}.csv`,
    csv: toCsv(
      CSV_COLUMNS,
      rows.map((r) => {
        const amount = minorToDecimal(r.amount_minor, r.currency);
        return [
          r.receipt_number,
          r.received_on,
          r.student_number,
          r.learner_name,
          r.payer_name,
          r.method,
          r.reference,
          r.invoice_numbers.join("; "),
          r.currency,
          amount,
          r.reversal_number ? "reversed" : "recorded",
          r.reversal_number,
          r.reversed_on,
          r.reversal_number ? amount : null,
        ];
      }),
    ),
  };
}

// ───────────── Reconciliation ─────────────

export interface ReconItem {
  kind: "payment" | "reversal";
  /** payments.id or payment_reversals.id. */
  id: string;
  payment_id: string;
  number: string;
  receipt_number: string;
  date: string;
  /** Payments positive, reversals negative. */
  amount_minor: number;
  reference: string | null;
  learner_name: string;
  student_number: string;
}

const scopeSchema = z
  .object({ method: z.enum(PAYMENT_METHODS, "v.required"), currency: currencyCode, campusId: z.union([z.literal(""), uuid]).optional(), from: date, to: date })
  .refine((f) => f.from <= f.to, { message: "v.dateOrder", path: ["to"] });
export type ReconScope = { method: PaymentMethod; currency: string; campusId: string | null; from: string; to: string };

/** Campuses this person may reconcile: null = every campus. */
export function reconcileCampuses(ctx: WorkspaceCtx): string[] | null {
  const s = campusScope(ctx, "payments.reconcile");
  return s === null ? null : [...new Set(s)];
}

function reconScope(ctx: WorkspaceCtx, input: unknown): ReconScope {
  const d = parse(scopeSchema, input);
  if (d.to > ctx.today) throw invalid({ to: "payments.error.futureDate" });
  const allowed = reconcileCampuses(ctx);
  let campusId = d.campusId || null;
  if (campusId && allowed && !allowed.includes(campusId)) throw notFound();
  if (!campusId && allowed) {
    // "All campuses" would claim more than a campus cashier can see.
    if (allowed.length !== 1) throw invalid({ campusId: "payments.error.chooseCampus" });
    campusId = allowed[0];
  }
  return { method: d.method, currency: d.currency, campusId, from: d.from, to: d.to };
}

/** Everything not reconciled yet up to the end date, including items left out of earlier reconciliations. */
async function unreconciled(tx: Queryable, ctx: WorkspaceCtx, s: ReconScope): Promise<ReconItem[]> {
  return many<ReconItem>(
    tx,
    `select * from (
       select 'payment' as kind, p.id, p.id as payment_id, p.receipt_number as number, p.receipt_number, p.received_on as date, p.amount_minor,
              p.reference, p.snapshot->>'learnerName' as learner_name, p.snapshot->>'learnerNumber' as student_number
         from payments p
        where p.institution_id=$1 and p.method=$2 and p.currency=$3 and ($4::uuid is null or p.campus_id=$4) and p.received_on <= $5
          and not exists (select 1 from reconciliation_items ri where ri.institution_id=p.institution_id and ri.payment_id=p.id)
       union all
       select 'reversal', r.id, p.id, r.number, p.receipt_number, r.reversed_on, -p.amount_minor,
              p.reference, p.snapshot->>'learnerName', p.snapshot->>'learnerNumber'
         from payment_reversals r join payments p on p.institution_id=r.institution_id and p.id=r.payment_id
        where p.institution_id=$1 and p.method=$2 and p.currency=$3 and ($4::uuid is null or p.campus_id=$4) and r.reversed_on <= $5
          and not exists (select 1 from reconciliation_items ri where ri.institution_id=r.institution_id and ri.reversal_id=r.id)
     ) x order by date, receipt_number, kind`,
    [ctx.institution.id, s.method, s.currency, s.campusId, s.to],
  );
}

/** Items to compare with a cash count or a statement. */
export async function reconciliationItems(ctx: WorkspaceCtx, input: unknown): Promise<{ scope: ReconScope; items: ReconItem[]; expectedMinor: number }> {
  assertFinance(ctx, "payments.reconcile");
  const scope = reconScope(ctx, input);
  return ctxTx(ctx, async (tx) => {
    if (scope.campusId && !(await one(tx, "select 1 from campuses where id=$1", [scope.campusId]))) throw notFound();
    const items = await unreconciled(tx, ctx, scope);
    return { scope, items, expectedMinor: sumMinor(items.map((i) => i.amount_minor)) };
  });
}

/** Currencies that have payments here, plus the institution's own. */
export async function paymentCurrencies(ctx: WorkspaceCtx): Promise<string[]> {
  assertFinance(ctx);
  const rows = await ctxTx(ctx, (tx) =>
    many<{ currency: string }>(tx, "select distinct currency from payments where ($1::uuid[] is null or campus_id = any($1))", [financeScope(ctx)]),
  );
  return [...new Set([ctx.institution.currency, ...rows.map((r) => r.currency)])].sort();
}

const itemKey = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;
const itemRef = z.object({ kind: z.enum(["payment", "reversal"]), id: uuid });
const closeSchema = z.object({
  /** Ticked items. */
  items: z.array(itemRef).min(1, "payments.error.noItems").max(5000),
  /** Listed items the person left out. */
  leftOut: z.array(itemRef).max(5000),
  /** The total shown when the person confirmed. */
  expectedMinor: z.number().int(),
  counted: z.string().trim().min(1, "v.required").max(40, "payments.error.amountSigned"),
  statementReference: text(120),
  note: text(1000),
  requestKey,
});

/** A statement can show more going out than coming in, so this amount may be negative. */
export function parseSignedMoney(input: string, currency: string): number | null {
  const s = input.trim().replace(/^\u2212/, "-");
  const negative = s.startsWith("-");
  const v = parseMoney(negative ? s.slice(1) : s, currency);
  return v === null || v === 0 ? v : negative ? -v : v;
}

/**
 * Close a reconciliation. The expected amount is computed again from the database; the close is
 * refused when an item was reconciled meanwhile or a ticked payment was reversed after the list was
 * opened. Payments recorded meanwhile don't block it: they wait for the next reconciliation.
 */
export async function closeReconciliation(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; number: string; replayed: boolean }> {
  assertFinance(ctx, "payments.reconcile");
  const scope = reconScope(ctx, input);
  const d = parse(closeSchema, input);
  const counted = parseSignedMoney(d.counted, scope.currency);
  if (counted === null) throw invalid({ counted: "payments.error.amountSigned" });
  const ticked = new Set(d.items.map(itemKey));
  if (ticked.size !== d.items.length) throw invalid({ items: "v.invalid" });
  const inst = ctx.institution.id;

  const replay = async (tx: Queryable) => {
    const r = await one<{
      id: string;
      number: string;
      campus_id: string | null;
      method: string;
      currency: string;
      period_from: string;
      period_to: string;
      counted_minor: number;
      statement_reference: string | null;
      note: string | null;
      closed_by: string;
    }>(
      tx,
      `select id, number, campus_id, method, currency, period_from, period_to, counted_minor, statement_reference, note, closed_by
         from reconciliations where institution_id=$1 and request_key=$2`,
      [inst, d.requestKey],
    );
    if (!r) return null;
    const stored = await many<{ kind: string; id: string }>(
      tx,
      `select case when payment_id is null then 'reversal' else 'payment' end as kind, coalesce(payment_id, reversal_id) as id
         from reconciliation_items where institution_id=$1 and reconciliation_id=$2`,
      [inst, r.id],
    );
    const same =
      r.closed_by === ctx.user.id &&
      r.campus_id === scope.campusId &&
      r.method === scope.method &&
      r.currency === scope.currency &&
      r.period_from === scope.from &&
      r.period_to === scope.to &&
      r.counted_minor === counted &&
      r.statement_reference === d.statementReference &&
      r.note === d.note &&
      stored.length === ticked.size &&
      stored.every((i) => ticked.has(itemKey(i)));
    if (!same) throw conflict("payments.error.keyReusedRecon");
    return { id: r.id, number: r.number, replayed: true };
  };

  try {
    return await ctxTx(ctx, async (tx) => {
      const prior = await replay(tx);
      if (prior) return prior;
      if (scope.campusId && !(await one(tx, "select 1 from campuses where id=$1", [scope.campusId]))) throw notFound();
      // Taking the number first makes closings of one institution wait for each other.
      const number = await nextDocumentNumber(tx, inst, "reconciliation");
      const late = await replay(tx);
      // Nothing was written, so roll back the number instead of leaving a gap.
      if (late) throw new ReplayedClose(late);
      const current = await unreconciled(tx, ctx, scope);
      const chosen = current.filter((i) => ticked.has(itemKey(i)));
      const known = new Set([...ticked, ...d.leftOut.map(itemKey)]);
      const unseenReversal = current.some((i) => i.kind === "reversal" && !known.has(itemKey(i)) && ticked.has(`payment:${i.payment_id}`));
      const expected = sumMinor(chosen.map((i) => i.amount_minor));
      if (chosen.length !== ticked.size || unseenReversal || expected !== d.expectedMinor) throw conflict("payments.error.itemsChanged");
      if (counted !== expected && !d.note) throw invalid({ note: "payments.error.noteRequired" });
      const r = await one<{ id: string }>(
        tx,
        `insert into reconciliations (institution_id, number, campus_id, method, currency, period_from, period_to, expected_minor, counted_minor, statement_reference, note, request_key, closed_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [inst, number, scope.campusId, scope.method, scope.currency, scope.from, scope.to, expected, counted, d.statementReference, d.note, d.requestKey, ctx.user.id],
      );
      for (const i of chosen)
        await tx.query("insert into reconciliation_items (institution_id, reconciliation_id, payment_id, reversal_id, amount_minor) values ($1,$2,$3,$4,$5)", [
          inst,
          r!.id,
          i.kind === "payment" ? i.id : null,
          i.kind === "reversal" ? i.id : null,
          i.amount_minor,
        ]);
      await audit(tx, inst, "reconciliation.closed", "reconciliation", r!.id, {
        number,
        method: scope.method,
        campusId: scope.campusId,
        items: chosen.length,
        balanced: counted === expected,
      });
      return { id: r!.id, number, replayed: false };
    });
  } catch (e) {
    if (e instanceof ReplayedClose) return e.result;
    if (isUniqueViolation(e, "reconciliations_institution_id_request_key_key")) {
      const r = await ctxTx(ctx, replay);
      if (r) return r;
    }
    if (isUniqueViolation(e, "reconciliation_items_institution_id_")) throw conflict("payments.error.itemsChanged");
    throw e;
  }
}

class ReplayedClose extends Error {
  constructor(readonly result: { id: string; number: string; replayed: boolean }) {
    super("replayed");
  }
}

export interface ReconciliationRow {
  id: string;
  number: string;
  campus_name: string | null;
  method: PaymentMethod;
  currency: string;
  period_from: string;
  period_to: string;
  expected_minor: number;
  counted_minor: number;
  difference_minor: number;
  statement_reference: string | null;
  note: string | null;
  closed_by_name: string;
  closed_at: Date;
}

const RECON_SQL = `
  select rc.id, rc.number, c.name as campus_name, rc.method, rc.currency, rc.period_from, rc.period_to, rc.expected_minor, rc.counted_minor,
         rc.difference_minor, rc.statement_reference, rc.note, u.display_name as closed_by_name, rc.closed_at
    from reconciliations rc left join campuses c on c.id=rc.campus_id join users u on u.id=rc.closed_by
   where ($1::uuid[] is null or rc.campus_id = any($1))`;
export const RECON_PAGE = 50;

/** A campus cashier sees their campuses' reconciliations, not institution-wide ones. */
export async function listReconciliations(ctx: WorkspaceCtx, page = 1): Promise<{ rows: ReconciliationRow[]; hasMore: boolean }> {
  assertFinance(ctx, "payments.reconcile");
  const p = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const rows = await ctxTx(ctx, (tx) =>
    many<ReconciliationRow>(tx, `${RECON_SQL} order by rc.closed_at desc, rc.number desc limit ${RECON_PAGE + 1} offset ${(p - 1) * RECON_PAGE}`, [reconcileCampuses(ctx)]),
  );
  return { rows: rows.slice(0, RECON_PAGE), hasMore: rows.length > RECON_PAGE };
}

export async function getReconciliation(ctx: WorkspaceCtx, id: string): Promise<ReconciliationRow & { items: ReconItem[] }> {
  assertFinance(ctx, "payments.reconcile");
  if (!isUuid(id)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await one<ReconciliationRow>(tx, `${RECON_SQL} and rc.id=$2`, [reconcileCampuses(ctx), id]);
    if (!r) throw notFound();
    const items = await many<ReconItem>(
      tx,
      `select case when ri.payment_id is null then 'reversal' else 'payment' end as kind, coalesce(ri.payment_id, ri.reversal_id) as id, p.id as payment_id,
              coalesce(rv.number, p.receipt_number) as number, p.receipt_number, coalesce(rv.reversed_on, p.received_on) as date, ri.amount_minor,
              p.reference, p.snapshot->>'learnerName' as learner_name, p.snapshot->>'learnerNumber' as student_number
         from reconciliation_items ri left join payment_reversals rv on rv.id=ri.reversal_id join payments p on p.id=coalesce(ri.payment_id, rv.payment_id)
        where ri.reconciliation_id=$1 order by date, p.receipt_number, kind`,
      [id],
    );
    return { ...r, items };
  });
}

// ───────────── Learner and guardian portal ─────────────

export interface FeeLearner {
  person_id: string;
  display_name: string;
  student_number: string;
}

/** Whose fees this person may open in the portal: themselves, and linked learners whose link shows fees. */
export async function feeLearners(ctx: WorkspaceCtx): Promise<FeeLearner[]> {
  assertModule(ctx, "fees");
  const ids = [...(ctx.isStudent ? [ctx.personId] : []), ...ctx.guardianOf.filter((g) => g.canViewFees).map((g) => g.studentPersonId)];
  if (!ids.length) return [];
  return ctxTx(ctx, (tx) =>
    many<FeeLearner>(
      tx,
      `select sp.person_id, p.display_name, sp.student_number from student_profiles sp join people p on p.id=sp.person_id
        where sp.person_id = any($1::uuid[]) order by (sp.person_id = $2) desc, p.display_name`,
      [ids, ctx.personId],
    ),
  );
}

export interface PortalFees {
  owed: { currency: string; balanceMinor: number; overdueMinor: number; next: { dueDate: string; amountMinor: number } | null }[];
  invoices: InvoiceBalance[];
  receipts: { id: string; receipt_number: string; received_on: string; currency: string; amount_minor: number; reversal_number: string | null; reversed_on: string | null }[];
  instructions: string | null;
}

/** Instalments from today on that payments and credits don't cover yet. */
function upcoming(i: InvoiceBalance, today: string): { dueDate: string; amountMinor: number }[] {
  if (i.balance_minor <= 0) return [];
  let covered = sumMinor([i.paid_minor, i.credits_minor, -i.charges_minor]);
  const out: { dueDate: string; amountMinor: number }[] = [];
  for (const s of i.installments) {
    covered = sumMinor([covered, -s.amountMinor]);
    const open = Math.min(Math.max(-covered, 0), s.amountMinor);
    if (open > 0 && s.dueDate >= today) out.push({ dueDate: s.dueDate, amountMinor: open });
  }
  return out;
}

/** What one learner owes and has paid, for the learner or a guardian with fee visibility. */
export async function portalFees(ctx: WorkspaceCtx, personId: string): Promise<PortalFees> {
  assertModule(ctx, "fees");
  const own = ctx.isStudent && ctx.personId === personId;
  if (!own && !ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewFees)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const invoices = await invoiceBalances(tx, ctx, "i.person_id=$1", [personId]);
    const receipts = await many<PortalFees["receipts"][number]>(
      tx,
      `select p.id, p.receipt_number, p.received_on, p.currency, p.amount_minor, r.number as reversal_number, r.reversed_on
         from payments p left join payment_reversals r on r.payment_id=p.id where p.person_id=$1 order by p.received_on desc, p.created_at desc`,
      [personId],
    );
    const settings = await one<{ payment_instructions: string | null }>(tx, "select payment_instructions from finance_settings where institution_id=$1", [ctx.institution.id]);
    const owed = perCurrency(invoices).map((c) => {
      const due = c.invoices.flatMap((i) => upcoming(i, ctx.today));
      const first = due.map((d) => d.dueDate).sort()[0];
      return {
        currency: c.currency,
        balanceMinor: c.balanceMinor,
        overdueMinor: c.overdueMinor,
        next: first ? { dueDate: first, amountMinor: sumMinor(due.filter((d) => d.dueDate === first).map((d) => d.amountMinor)) } : null,
      };
    });
    return { owed, invoices, receipts, instructions: settings?.payment_instructions ?? null };
  });
}
