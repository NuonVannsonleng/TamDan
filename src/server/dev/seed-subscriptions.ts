// SYNTHETIC DEMO DATA (local development and tests only): one institution in each situation a TamDan
// plan can be in, made through the regular services and then moved back in time.
import { randomUUID } from "node:crypto";
import { systemQuery, systemTx } from "../db";
import type { WorkspaceCtx } from "../access/context";
import type { UserRow } from "../services/accounts";
import { choosePlan, offeredPlans, previewPlanChange, requestCustomPlan, subscriptionTick } from "../services/subscriptions";
import { recordEntry, savePlatformSettings, getPlatformSettings } from "../services/platform-billing";
import { minorToDecimal } from "@/lib/money";

/** Move everything about this institution's subscription `days` into the past. Demo data only. */
async function shift(institutionId: string, days: number) {
  await systemTx(async (tx) => {
    for (const t of ["subscription_periods", "subscription_invoices", "subscription_entries"]) await tx.query(`alter table ${t} disable trigger keep_issued`);
    await tx.query("update subscription_periods set starts_on = starts_on - $2::int, ends_on = ends_on - $2::int where institution_id=$1", [institutionId, days]);
    await tx.query(
      `update subscription_invoices set issued_on = issued_on - $2::int, due_on = due_on - $2::int, period_start = period_start - $2::int, period_end = period_end - $2::int,
              created_at = created_at - make_interval(days => $2::int) where institution_id=$1`,
      [institutionId, days],
    );
    await tx.query("update subscription_entries set received_on = received_on - $2::int, created_at = created_at - make_interval(days => $2::int) where institution_id=$1", [institutionId, days]);
    for (const t of ["subscription_periods", "subscription_invoices", "subscription_entries"]) await tx.query(`alter table ${t} enable trigger keep_issued`);
  });
}

async function choose(owner: WorkspaceCtx, code: string, interval: "month" | "year") {
  const planId = (await offeredPlans()).find((p) => p.code === code)?.id;
  if (!planId) return null; // the operator removed or renamed the plan
  const c = await previewPlanChange(owner, { planId, interval });
  const r = await choosePlan(owner, { planId, interval, requestKey: randomUUID(), expected: { kind: c.kind, amountMinor: c.amountMinor, startsOn: c.startsOn } });
  return { ...r, amount: minorToDecimal(c.amountMinor, c.currency) };
}

async function chooseAndPay(operator: UserRow, owner: WorkspaceCtx, code: string, interval: "month" | "year", receivedOn: string) {
  const r = await choose(owner, code, interval);
  if (r?.invoiceId) await recordEntry(operator, { invoiceId: r.invoiceId, kind: "payment", amount: r.amount, method: "bank_transfer", reference: "DEMO-TRANSFER", receivedOn, requestKey: randomUUID() });
}

/**
 * Sunrise pays yearly for everything; Mekong's monthly renewal invoice is waiting; Riverside's trial
 * ends in a few days and it asked for a custom plan; Lotus never chose a plan and is read-only. Call last: Lotus can't change after.
 */
export async function seedSubscriptions(d: { operator: UserRow; sunrise?: WorkspaceCtx; mekong?: WorkspaceCtx; riverside?: WorkspaceCtx; lotus: WorkspaceCtx; realToday: string }) {
  const s = await getPlatformSettings(d.operator);
  if (!s.payment_instructions)
    await savePlatformSettings(d.operator, {
      trialDays: s.trial_days,
      graceDays: s.grace_days,
      renewalNoticeDays: s.renewal_notice_days,
      paymentDueDays: s.payment_due_days,
      sellerName: s.seller_name,
      sellerDetails: s.seller_details,
      paymentInstructions: "DEMO ONLY. Do not send money. A real invoice shows the bank and account name here.",
    });
  if (d.sunrise) {
    await shift(d.sunrise.institution.id, 30); // the trial ended yesterday
    await chooseAndPay(d.operator, d.sunrise, "campus", "year", d.realToday);
    await shift(d.sunrise.institution.id, 60);
  }
  if (d.mekong) {
    await shift(d.mekong.institution.id, 30);
    await chooseAndPay(d.operator, d.mekong, "growth", "month", d.realToday);
    await shift(d.mekong.institution.id, 24);
    await subscriptionTick(d.mekong.institution.id);
  }
  if (d.riverside) {
    await shift(d.riverside.institution.id, 25);
    await requestCustomPlan(d.riverside, { students: 400, campuses: 4, interval: "month", note: "Demo request: a few small campuses, short courses only." });
  }
  await shift(d.lotus.institution.id, 50);
  // The reminders these moves caused are noise in the local test inbox.
  await systemQuery("delete from dev_outbox where to_email like '%@demo.tamdan.test' and (subject like 'mail.sub%' or subject = 'mail.trialEnding.subject')");
}
