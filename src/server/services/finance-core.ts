// Shared finance building blocks (phase 3): document numbers, issuing an invoice, balances and the
// billing view of a learner. Billing (fees.ts) and cashier (payments.ts) services build on these so
// every screen, receipt and export computes the same balance. Callers check permissions first.
import { many, one, type Queryable } from "../db";
import { conflict, invalid, notFound } from "../errors";
import { campusScope, can, inCampusScope, type WorkspaceCtx } from "../access/context";
import { balanceOf, invoiceState, overdueOf, sumMinor, type BalanceInput, type InvoiceLineDraft, type InvoiceState } from "@/lib/money";

export type DocumentKind = "invoice" | "receipt" | "adjustment" | "reversal" | "reconciliation" | "certificate" | "help";
const PREFIX: Record<DocumentKind, string> = { invoice: "INV", receipt: "RCT", adjustment: "ADJ", reversal: "REV", reconciliation: "REC", certificate: "CERT", help: "HELP" };

/** Take the next number of a kind. The counter row stays locked until the transaction ends, so a
 *  rolled-back document never leaves a gap and two cashiers never get the same number. */
export async function nextDocumentNumber(tx: Queryable, institutionId: string, kind: DocumentKind): Promise<string> {
  await tx.query("insert into document_counters (institution_id, kind) values ($1,$2) on conflict (institution_id, kind) do nothing", [institutionId, kind]);
  const r = await one<{ n: number }>(
    tx,
    "update document_counters set next_value = next_value + 1 where institution_id=$1 and kind=$2 returning next_value - 1 as n",
    [institutionId, kind],
  );
  return `${PREFIX[kind]}-${String(r!.n).padStart(6, "0")}`;
}

/** The only learner fields finance screens may show (spec section 4). */
export interface BillingStudent {
  person_id: string;
  student_number: string;
  display_name: string;
  local_name: string | null;
  campus_id: string;
  campus_name: string;
  status: string;
}

/** Billing view of a learner. Reports "not found" outside the caller's finance campus scope. */
export async function billingStudent(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<BillingStudent> {
  const s = await one<BillingStudent>(
    tx,
    `select sp.person_id, sp.student_number, p.display_name, p.local_name, sp.campus_id, c.name as campus_name, sp.status
       from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id where sp.person_id=$1`,
    [personId],
  );
  if (!s || !inCampusScope(ctx, "finance.view", s.campus_id)) throw notFound();
  return s;
}

/**
 * Who may read a learner's invoices and receipts: finance staff in campus scope, the learner, and
 * guardians whose link allows fees. Returns null for everyone else; callers answer "not found".
 */
export async function feeAccess(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<"staff" | "self" | "guardian" | null> {
  if (can(ctx, "finance.view")) {
    const s = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [personId]);
    if (s && inCampusScope(ctx, "finance.view", s.campus_id)) return "staff";
  }
  if (ctx.isStudent && ctx.personId === personId) return "self";
  if (ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewFees)) return "guardian";
  return null;
}

// ───────────── Issuing ─────────────

export interface NewInvoice {
  student: Pick<BillingStudent, "person_id" | "student_number" | "display_name" | "campus_id">;
  description: string;
  currency: string;
  lines: InvoiceLineDraft[];
  installments: { dueDate: string; amountMinor: number }[];
  issuedOn: string;
  feePlanId?: string | null;
  note?: string | null;
  requestKey?: string | null;
}

/** Write an issued invoice with its lines and schedule. Refuses lines and schedules that don't add up. */
export async function insertInvoice(tx: Queryable, ctx: WorkspaceCtx, d: NewInvoice): Promise<{ id: string; number: string; totalMinor: number }> {
  if (!d.lines.some((l) => l.kind === "charge")) throw invalid({ lines: "v.required" });
  const totalMinor = sumMinor(d.lines.map((l) => l.amountMinor));
  if (totalMinor < 0) throw invalid({ lines: "v.invalid" });
  if (!d.installments.length || sumMinor(d.installments.map((i) => i.amountMinor)) !== totalMinor) throw invalid({ installments: "v.invalid" });
  const inst = ctx.institution.id;
  const number = await nextDocumentNumber(tx, inst, "invoice");
  const inv = await one<{ id: string }>(
    tx,
    `insert into invoices (institution_id, number, person_id, campus_id, student_name, student_number, fee_plan_id, description, currency, total_minor, issued_on, note, request_key, issued_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [
      inst,
      number,
      d.student.person_id,
      d.student.campus_id,
      d.student.display_name,
      d.student.student_number,
      d.feePlanId ?? null,
      d.description,
      d.currency,
      totalMinor,
      d.issuedOn,
      d.note ?? null,
      d.requestKey ?? null,
      ctx.user.id,
    ],
  );
  for (const [i, l] of d.lines.entries())
    await tx.query("insert into invoice_lines (institution_id, invoice_id, kind, description, amount_minor, award_id, sort) values ($1,$2,$3,$4,$5,$6,$7)", [
      inst,
      inv!.id,
      l.kind,
      l.description,
      l.amountMinor,
      l.awardId,
      i,
    ]);
  for (const s of d.installments)
    await tx.query("insert into invoice_installments (institution_id, invoice_id, due_date, amount_minor) values ($1,$2,$3,$4)", [inst, inv!.id, s.dueDate, s.amountMinor]);
  return { id: inv!.id, number, totalMinor };
}

// ───────────── Balances ─────────────

export interface InvoiceBalance {
  id: string;
  number: string;
  person_id: string;
  campus_id: string;
  student_name: string;
  student_number: string;
  fee_plan_id: string | null;
  description: string;
  currency: string;
  issued_on: string;
  status: "issued" | "void";
  total_minor: number;
  charges_minor: number;
  credits_minor: number;
  paid_minor: number;
  installments: { dueDate: string; amountMinor: number }[];
  /** Derived with src/lib/money.ts. A void invoice owes nothing. */
  balance_minor: number;
  overdue_minor: number;
  next_due: string | null;
  state: InvoiceState;
}

/** Column `b` alias rules: use `i` for invoices in `where`. Parameters start at $1. */
const BALANCE_SQL = `
  select i.id, i.number, i.person_id, i.campus_id, i.student_name, i.student_number, i.fee_plan_id, i.description, i.currency,
         i.issued_on, i.status, i.total_minor,
         coalesce((select sum(a.amount_minor) from invoice_adjustments a where a.institution_id=i.institution_id and a.invoice_id=i.id and a.kind='charge'), 0)::bigint as charges_minor,
         coalesce((select sum(a.amount_minor) from invoice_adjustments a where a.institution_id=i.institution_id and a.invoice_id=i.id and a.kind='credit'), 0)::bigint as credits_minor,
         coalesce((select sum(pa.amount_minor) from payment_allocations pa where pa.institution_id=i.institution_id and pa.invoice_id=i.id
                     and not exists (select 1 from payment_reversals r where r.institution_id=pa.institution_id and r.payment_id=pa.payment_id)), 0)::bigint as paid_minor,
         coalesce((select json_agg(json_build_object('dueDate', s.due_date, 'amountMinor', s.amount_minor) order by s.due_date)
                     from invoice_installments s where s.institution_id=i.institution_id and s.invoice_id=i.id), '[]') as installments
    from invoices i`;

export const amountsOf = (r: Pick<InvoiceBalance, "total_minor" | "charges_minor" | "credits_minor" | "paid_minor">): BalanceInput => ({
  totalMinor: r.total_minor,
  chargesMinor: r.charges_minor,
  creditsMinor: r.credits_minor,
  paidMinor: r.paid_minor,
});

function derive(r: InvoiceBalance, today: string): InvoiceBalance {
  const a = amountsOf(r);
  const open = r.status === "issued";
  const balance = open ? balanceOf(a) : 0;
  // First instalment not yet covered by payments and credits.
  let covered = r.paid_minor + r.credits_minor - r.charges_minor;
  let next: string | null = null;
  if (balance > 0)
    for (const s of r.installments) {
      covered -= s.amountMinor;
      if (covered < 0) {
        next = s.dueDate;
        break;
      }
    }
  return { ...r, balance_minor: balance, overdue_minor: open ? overdueOf(a, r.installments, today) : 0, next_due: next, state: invoiceState(r.status, a) };
}

/**
 * Invoices with balances. `where` may use alias `i` and $1… parameters. This does NOT check access:
 * the caller must limit the rows to what the user may see.
 */
export async function invoiceBalances(tx: Queryable, ctx: WorkspaceCtx, where: string, params: unknown[], order = "i.issued_on desc, i.number desc"): Promise<InvoiceBalance[]> {
  const rows = await many<InvoiceBalance>(tx, `${BALANCE_SQL} where ${where} order by ${order}`, params);
  return rows.map((r) => derive(r, ctx.today));
}

/**
 * Lock invoices (in id order, so two cashiers can't deadlock) and return their current balances.
 * Every payment, adjustment, void and reversal must lock its invoices first.
 */
export async function lockInvoices(tx: Queryable, ctx: WorkspaceCtx, ids: string[]): Promise<Map<string, InvoiceBalance>> {
  const unique = [...new Set(ids)];
  await tx.query("select id from invoices where id = any($1::uuid[]) order by id for update", [unique]);
  const rows = await invoiceBalances(tx, ctx, "i.id = any($1::uuid[])", [unique]);
  if (rows.length !== unique.length) throw notFound();
  return new Map(rows.map((r) => [r.id, r]));
}

/** Campus filter of a finance permission for SQL: null = every campus. */
export const financeScope = (ctx: WorkspaceCtx) => campusScope(ctx, "finance.view");

export function assertOpenInvoice(i: InvoiceBalance) {
  if (i.status === "void") throw conflict("fees.error.invoiceVoid");
}
