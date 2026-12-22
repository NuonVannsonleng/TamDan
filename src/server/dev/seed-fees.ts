// SYNTHETIC DEMO DATA (local development and tests only): fee plans, scholarships and invoices.
//
// Every plan, charge and scholarship is labelled "Example"; no amount is a real or suggested fee.
// - an active USD plan billed to the first five learners: one instalment overdue, one to come;
// - a percentage and a fixed scholarship: learner 2 and learner 3 hold them, so their invoices show it;
// - a credit on learner 4's invoice and an extra charge on learner 5's;
// - learner 6 was billed by mistake and the invoice was voided, so they can be billed again;
// - a draft plan to edit and activate, and example payment instructions.
import type { Queryable } from "../db";
import { one } from "../db";
import type { WorkspaceCtx } from "../access/context";
import { addDays } from "@/lib/dates";
import { computeBatch, insertPlan, loadPlan } from "../services/fees";
import { insertInvoice, nextDocumentNumber } from "../services/finance-core";

export interface FeesSeedIds {
  /** Someone with all finance permissions there (owner or finance officer), context built for the demo's current date. */
  ctx: WorkspaceCtx;
  /** At least six active learners' person ids. [0] should be the learner with a student account and a guardian. */
  learnerPersonIds: string[];
  periodId?: string | null;
  programId?: string | null;
}

/** Run once per institution, inside ctxTx(ctx, …) or a system transaction. Re-running is a no-op. */
export async function seedFees(tx: Queryable, ids: FeesSeedIds): Promise<void> {
  const { ctx } = ids;
  const inst = ctx.institution.id;
  if (ids.learnerPersonIds.length < 6) throw new Error("seedFees needs at least six learners");
  if (await one(tx, "select 1 from invoices where institution_id=$1 and request_key like 'demo-fees:%'", [inst])) return;
  const day = (n: number) => addDays(ctx.today, n);
  const learners = ids.learnerPersonIds.slice(0, 6);
  const links = { currency: "USD", periodId: ids.periodId ?? null, programId: ids.programId ?? null };

  await tx.query(
    `insert into finance_settings (institution_id, payment_instructions, receipt_note, updated_by) values ($1,$2,$3,$4) on conflict (institution_id) do nothing`,
    [inst, "Example: pay at the front office, Monday to Friday, 08:00 to 16:00. Bring this invoice.", "Example: please keep this receipt.", ctx.user.id],
  );

  const plan = await insertPlan(tx, ctx, {
    ...links,
    name: "Example term fees",
    description: "Example amounts for the demo. Replace them with your own.",
    items: [
      { label: "Example tuition", amountMinor: 40000, scholarshipApplies: true },
      { label: "Example learning materials", amountMinor: 5000, scholarshipApplies: false },
    ],
    installments: [
      { dueDate: day(-20), shareBp: 5000 },
      { dueDate: day(40), shareBp: 5000 },
    ],
  });
  await tx.query("update fee_plans set status='active', version=version+1 where institution_id=$1 and id=$2", [inst, plan.id]);
  await insertPlan(tx, ctx, {
    ...links,
    name: "Example next term fees (draft)",
    description: "Example draft. Edit it, then activate it.",
    items: [{ label: "Example tuition", amountMinor: 42000, scholarshipApplies: true }],
    installments: [{ dueDate: day(120), shareBp: 10000 }],
  });

  const award = async (personId: string, name: string, percentBp: number | null, amountMinor: number | null) => {
    const s = await one<{ id: string }>(tx, "insert into scholarships (institution_id, name, kind, percent_bp, amount_minor, currency, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id", [
      inst,
      name,
      percentBp === null ? "fixed" : "percent",
      percentBp,
      amountMinor,
      amountMinor === null ? null : "USD",
      ctx.user.id,
    ]);
    await tx.query("insert into scholarship_awards (institution_id, scholarship_id, person_id, start_date, reason, awarded_by) values ($1,$2,$3,$4,'Example reason for the demo',$5)", [inst, s!.id, personId, day(-60), ctx.user.id]);
  };
  await award(learners[1], "Example 25% scholarship", 2500, null);
  await award(learners[2], "Example USD 50 support", null, 5000);

  // Issued 40 days ago with the same calculation as the billing page.
  const then = { ...ctx, today: day(-40) };
  const preview = await computeBatch(tx, then, await loadPlan(tx, plan.id, true), learners);
  const invoiceOf = new Map<string, string>();
  for (const r of preview.rows) {
    const inv = await insertInvoice(tx, then, {
      student: r.student,
      description: preview.planName,
      currency: preview.currency,
      lines: r.lines,
      installments: r.installments,
      issuedOn: preview.issuedOn,
      feePlanId: plan.id,
      note: "Example amounts for the demo.",
      requestKey: `demo-fees:${r.student.person_id}`,
    });
    invoiceOf.set(r.student.person_id, inv.id);
  }

  const adjust = async (personId: string, kind: "credit" | "charge", amountMinor: number, reason: string) =>
    tx.query("insert into invoice_adjustments (institution_id, number, invoice_id, kind, amount_minor, reason, adjusted_on, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)", [
      inst,
      await nextDocumentNumber(tx, inst, "adjustment"),
      invoiceOf.get(personId),
      kind,
      amountMinor,
      reason,
      day(-15),
      ctx.user.id,
    ]);
  await adjust(learners[3], "credit", 2000, "Example: materials returned");
  await adjust(learners[4], "charge", 1000, "Example: replacement book");
  await tx.query("update invoices set status='void', voided_by=$3, voided_at=now(), void_reason='Example: billed by mistake' where institution_id=$1 and id=$2", [inst, invoiceOf.get(learners[5]), ctx.user.id]);
}
