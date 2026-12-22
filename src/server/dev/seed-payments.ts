// SYNTHETIC DEMO DATA (local development and tests only): payments, receipts and a reversal.
//
// Everything is labelled "Example" and no amount is a real fee. The payments are left unreconciled
// so a cash count or a statement can be tried straight away.
// - learner 1: a USD 300.00 invoice in two instalments with USD 120.00 paid in cash, so the receipt
//   shows USD 180.00 remaining.
// - learner 2: a USD 250.00 invoice settled by bank transfer, after a cash payment recorded by
//   mistake and reversed.
// - learner 3: a KHR invoice partly paid by mobile wallet (currencies are never added together).
import type { Queryable } from "../db";
import { one } from "../db";
import type { WorkspaceCtx } from "../access/context";
import { addDays } from "@/lib/dates";
import { parseMoney } from "@/lib/money";
import { billingStudent, insertInvoice } from "../services/finance-core";
import { parsePayment, recordPaymentTx, reversePaymentTx } from "../services/payments";

export interface PaymentsSeedIds {
  /** Someone with all finance permissions there (owner or finance officer), context built for the demo's current date. */
  ctx: WorkspaceCtx;
  /** At least three learners' person ids. [0] should be the learner with a student account and a guardian. */
  learnerPersonIds: string[];
}

/** Run once per institution, inside ctxTx(ctx, …) or a system transaction. Re-running is a no-op. */
export async function seedPayments(tx: Queryable, ids: PaymentsSeedIds): Promise<void> {
  const { ctx } = ids;
  const inst = ctx.institution.id;
  if (await one(tx, "select 1 from payments where institution_id=$1 and request_key like 'demo-payment-%'", [inst])) return;
  const day = (n: number) => addDays(ctx.today, n);

  const invoice = async (personId: string, description: string, currency: string, total: string, schedule: [string, string][]) =>
    insertInvoice(tx, ctx, {
      student: await billingStudent(tx, ctx, personId),
      description,
      currency,
      lines: [{ kind: "charge", description, amountMinor: parseMoney(total, currency)!, awardId: null }],
      installments: schedule.map(([dueDate, amount]) => ({ dueDate, amountMinor: parseMoney(amount, currency)! })),
      issuedOn: day(-30),
      note: "Example amounts for the demo.",
    });
  let n = 0;
  const pay = (personId: string, currency: string, invoiceId: string, amount: string, method: string, on: string, extra: { reference?: string; payerName?: string } = {}) =>
    recordPaymentTx(
      tx,
      ctx,
      parsePayment(ctx, { personId, currency, amount, method, receivedOn: on, ...extra, allocations: [{ invoiceId, amount }], requestKey: `demo-payment-${++n}` }),
    );

  const [a, b, c] = ids.learnerPersonIds;
  const ia = await invoice(a, "Example books and uniform", "USD", "300.00", [
    [day(-10), "150.00"],
    [day(30), "150.00"],
  ]);
  await pay(a, "USD", ia.id, "120.00", "cash", day(-12), { payerName: "Example payer" });

  const ib = await invoice(b, "Example activities fee", "USD", "250.00", [[day(-5), "250.00"]]);
  const mistake = await pay(b, "USD", ib.id, "25.00", "cash", day(-6));
  await reversePaymentTx(tx, ctx, mistake.id, "Example: amount typed wrong");
  await pay(b, "USD", ib.id, "250.00", "bank_transfer", day(-6), { reference: "EXAMPLE-TRF-001" });

  const ic = await invoice(c, "Example transport", "KHR", "400000", [[day(14), "400000"]]);
  await pay(c, "KHR", ic.id, "150000", "mobile_wallet", day(-2), { reference: "EXAMPLE-WALLET-01" });
}
