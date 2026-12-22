import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { systemQuery } from "@/server/db";
import { addDays } from "@/lib/dates";
import { periodEnd, upgradeCharge } from "@/lib/billing";
import type { WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";
import { updateInstitutionSettings } from "@/server/services/institutions";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createStudent, listStudents, setStudentStatus } from "@/server/services/students";
import { createInvitation, revokeInvitation } from "@/server/services/invitations";
import { createTitle, listTitles } from "@/server/services/library";
import { choosePlan, offeredPlans, previewPlanChange, runSubscriptionTicks, setRenewal, subscriptionInvoice, subscriptionOverview, subscriptionTick, withdrawInvoice, type PlanRow } from "@/server/services/subscriptions";
import {
  allPlans, endComplimentary, extendTrial, grantComplimentary, operatorAccount, operatorInstitutionList, operatorInvoice, operatorInvoices, recordEntry, renewOnCurrentTerms, reverseEntry, savePlan, savePlatformSettings, voidInvoice,
} from "@/server/services/platform-billing";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

let owner: UserRow;
let operator: UserRow;
let plans: Record<string, PlanRow>;
let n = 0;

/** A fresh institution with its trial. */
async function school() {
  const slug = `sub-${++n}`;
  const { id } = await makeInstitution(owner, slug);
  return { id, slug, ctx: () => ctxFor(owner, slug) };
}
/** Pretend `days` have passed for this institution's subscription. */
async function pass(id: string, days: number) {
  await systemQuery("alter table subscription_periods disable trigger keep_issued");
  await systemQuery("alter table subscription_invoices disable trigger keep_issued");
  await systemQuery("update subscription_periods set starts_on = starts_on - $2::int, ends_on = ends_on - $2::int where institution_id=$1", [id, days]);
  await systemQuery("update subscription_invoices set due_on = due_on - $2::int, period_start = period_start - $2::int, period_end = period_end - $2::int where institution_id=$1", [id, days]);
  await systemQuery("alter table subscription_periods enable trigger keep_issued");
  await systemQuery("alter table subscription_invoices enable trigger keep_issued");
}
let k = 0;
const key = () => `test-key-${++k}`;
async function choose(ctx: WorkspaceCtx, code: string, interval: "month" | "year" = "month", requestKey = key()) {
  const c = await previewPlanChange(ctx, { planId: plans[code].id, interval });
  return choosePlan(ctx, { planId: plans[code].id, interval, requestKey, expected: { kind: c.kind, amountMinor: c.amountMinor, startsOn: c.startsOn } });
}
const pay = (invoiceId: string, amount: string, receivedOn: string, requestKey = key()) => recordEntry(operator, { invoiceId, kind: "payment", amount, method: "bank_transfer", receivedOn, requestKey });
/** A school that pays for a plan, already in use. */
async function paidSchool(code: string, interval: "month" | "year" = "month") {
  const s = await school();
  await pass(s.id, 30 + 14 + 5); // trial and grace are over
  const ctx = await s.ctx();
  const { invoiceId } = await choose(ctx, code, interval);
  const { invoice } = await subscriptionInvoice(ctx, invoiceId!);
  await pay(invoiceId!, (invoice.amount_minor / 100).toFixed(2), ctx.plan.today);
  return { ...s, invoiceId: invoiceId! };
}
let sn = 0;
const student = async (ctx: WorkspaceCtx) => createStudent(ctx, { studentNumber: `S-${++sn}`, displayName: `Learner ${sn}`, campusId: (await listCampuses(ctx))[0].id, enrollmentDate: ctx.today });

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Plan Owner");
  operator = await makeUser("Platform Operator");
  await systemQuery("update users set is_platform_operator=true where id=$1", [operator.id]);
  operator = { ...operator, is_platform_operator: true };
  plans = Object.fromEntries((await offeredPlans()).map((p) => [p.code, p]));
});

describe("billing arithmetic", () => {
  it("ends a period the day before the same day next month or year, never short in a short month", () => {
    expect(periodEnd("2026-03-10", "month")).toBe("2026-04-09");
    expect(periodEnd("2026-12-01", "month")).toBe("2026-12-31");
    expect(periodEnd("2026-01-31", "month")).toBe("2026-02-28");
    expect(periodEnd("2028-02-29", "year")).toBe("2029-02-28");
    expect(periodEnd("2026-07-01", "year")).toBe("2027-06-30");
  });
  it("charges an upgrade for the days left only, in whole minor units", () => {
    expect(upgradeCharge(2500, 7500, "2026-06-16", "2026-06-01", "2026-06-30")).toEqual({ amountMinor: 2500, days: 15, of: 30 });
    expect(upgradeCharge(2500, 7500, "2026-06-30", "2026-06-01", "2026-06-30").amountMinor).toBe(167);
    expect(upgradeCharge(7500, 2500, "2026-06-16", "2026-06-01", "2026-06-30").amountMinor).toBe(0);
  });
});

describe("trial, grace days and read-only", () => {
  it("starts with a 30-day trial with every module and no limits", async () => {
    const s = await school();
    const { plan } = await s.ctx();
    expect(plan).toMatchObject({ kind: "trial", state: "active", modules: null, studentLimit: null });
    expect(plan.endsOn).toBe(addDays(plan.today, 29));
  });

  it("keeps working in the grace days, then refuses every change but still reads and exports", async () => {
    const s = await school();
    const before = await student(await s.ctx());
    await pass(s.id, 30);
    let ctx = await s.ctx();
    expect(ctx.plan.state).toBe("grace");
    await student(ctx);
    const invite = await createInvitation(ctx, { email: "late@example.test", role: "teacher" });
    await pass(s.id, 13); // last grace day
    expect((await s.ctx()).plan.state).toBe("grace");
    await pass(s.id, 1);
    ctx = await s.ctx();
    expect(ctx.plan.state).toBe("read_only");
    expect((await listStudents(ctx, {})).total).toBe(2);
    expect(await expectCode(student(ctx), "forbidden")).toMatchObject({ messageKey: "error.planReadOnly" });
    await expectCode(setStudentStatus(ctx, before.personId, { status: "withdrawn", effectiveDate: ctx.today, reason: "moved away" }), "forbidden");
    await expectCode(updateInstitutionSettings(ctx, { name: "New name" }), "forbidden");
    await expectCode(createInvitation(ctx, { email: "x@example.test", role: "teacher" }), "forbidden");
    // Ending access is never blocked.
    const [row] = await systemQuery<{ id: string }>("select id from invitations where institution_id=$1 and email='late@example.test'", [s.id]);
    expect(invite.link).toBeTruthy();
    await revokeInvitation(ctx, row.id);
  });

  it("does not touch another institution that is still in its trial", async () => {
    const lapsed = await school();
    const fine = await school();
    await pass(lapsed.id, 60);
    await expectCode(student(await lapsed.ctx()), "forbidden");
    await student(await fine.ctx());
  });

  it("reminds the owner once per step, whatever the number of runs", async () => {
    const s = await school();
    const mails = async () => (await systemQuery<{ subject: string }>("select subject from dev_outbox where link like $1 order by created_at", [`%/w/${s.slug}/subscription`])).map((m) => m.subject);
    await subscriptionTick(s.id);
    expect(await mails()).toEqual([]);
    await pass(s.id, 23);
    await subscriptionTick(s.id);
    await subscriptionTick(s.id);
    expect(await mails()).toEqual(["mail.trialEnding.subject"]);
    await pass(s.id, 7);
    await subscriptionTick(s.id);
    await pass(s.id, 14);
    await runSubscriptionTicks();
    await runSubscriptionTicks();
    expect(await mails()).toEqual(["mail.trialEnding.subject", "mail.subGrace.subject", "mail.subReadOnly.subject"]);
  });
});

describe("choosing and paying for a plan", () => {
  it("issues one invoice, honours the rest of the trial and starts only when paid", async () => {
    const s = await school();
    const ctx = await s.ctx();
    const rk = key();
    const first = await choose(ctx, "starter", "month", rk);
    const again = await choosePlan(ctx, { planId: plans.starter.id, interval: "month", requestKey: rk, expected: { kind: "invoice", amountMinor: 2500, startsOn: addDays(ctx.plan.today, 30) } });
    expect(again).toEqual(first);
    const { invoice } = await subscriptionInvoice(ctx, first.invoiceId!);
    expect(invoice).toMatchObject({ amount_minor: 2500, currency: "USD", status: "open", purpose: "start" });
    await pay(invoice.id, "10.00", ctx.plan.today);
    expect((await subscriptionOverview(ctx)).openInvoice?.settled_minor).toBe(1000);
    await expectCode(pay(invoice.id, "15.01", ctx.plan.today), "validation");
    const r = await pay(invoice.id, "15.00", ctx.plan.today);
    expect(r).toEqual({ settled: true, startsOn: addDays(ctx.plan.today, 30) });
    const now = await s.ctx();
    expect(now.plan.kind).toBe("trial"); // the trial runs to its end
    await pass(s.id, 30);
    expect((await s.ctx()).plan).toMatchObject({ kind: "paid", state: "active", nameEn: "Starter", studentLimit: 300 });
  });

  it("recording the same payment twice records it once", async () => {
    const s = await school();
    const ctx = await s.ctx();
    const { invoiceId } = await choose(ctx, "growth");
    const rk = key();
    await pay(invoiceId!, "20.00", ctx.plan.today, rk);
    await pay(invoiceId!, "20.00", ctx.plan.today, rk);
    await expectCode(pay(invoiceId!, "25.00", ctx.plan.today, rk), "conflict");
    expect((await operatorInvoice(operator, invoiceId!)).entries).toHaveLength(1);
  });

  it("refuses when the price moved after the preview", async () => {
    const s = await school();
    const ctx = await s.ctx();
    await expectCode(choosePlan(ctx, { planId: plans.starter.id, interval: "month", requestKey: key(), expected: { kind: "invoice", amountMinor: 2400, startsOn: addDays(ctx.plan.today, 30) } }), "conflict");
  });

  it("replaces an unpaid request, never one that has money on it", async () => {
    const s = await school();
    const ctx = await s.ctx();
    const a = await choose(ctx, "starter");
    const b = await choose(ctx, "growth");
    expect((await subscriptionInvoice(ctx, a.invoiceId!)).invoice).toMatchObject({ status: "void", void_reason: "replaced" });
    await pay(b.invoiceId!, "5.00", ctx.plan.today);
    await expectCode(choose(ctx, "starter"), "conflict");
    await expectCode(withdrawInvoice(ctx, b.invoiceId!), "conflict");
  });

  it("a plan that is too small is refused with the reason", async () => {
    const s = await school();
    const ctx = await s.ctx();
    await addCampus(ctx, "Second campus");
    expect((await previewPlanChange(ctx, { planId: plans.free.id, interval: "month" })).blocked).toBe("campuses");
    expect(await expectCode(choose(ctx, "free"), "conflict")).toMatchObject({ messageKey: "subscription.error.tooManyCampuses" });
  });

  it("free plan starts after the trial and stays, with its limits", async () => {
    const s = await school();
    const ctx = await s.ctx();
    expect((await choose(ctx, "free")).invoiceId).toBeNull();
    await pass(s.id, 200);
    const later = await s.ctx();
    expect(later.plan).toMatchObject({ kind: "free", state: "active", studentLimit: 50, modules: [] });
    expect(await expectCode(addCampus(later, "Another"), "forbidden")).toMatchObject({ messageKey: "error.planCampusLimit" });
  });

  it("only the owner sees or changes the plan", async () => {
    const s = await school();
    const ctx = await s.ctx();
    const director = { ...ctx, perms: new Set([...ctx.perms].filter((p) => p !== "subscription.manage")) } as WorkspaceCtx;
    await expectCode(subscriptionOverview(director), "forbidden");
    await expectCode(choose(director, "starter"), "forbidden");
    await expectCode(setRenewal(director, false), "forbidden");
  });

  it("another institution's invoice does not exist", async () => {
    const a = await school();
    const b = await school();
    const { invoiceId } = await choose(await a.ctx(), "starter");
    await expectCode(subscriptionInvoice(await b.ctx(), invoiceId!), "not_found");
    await expectCode(withdrawInvoice(await b.ctx(), invoiceId!), "not_found");
  });
});

describe("limits and modules", () => {
  it("stops at the student limit, also when restoring, and keeps everyone already there", async () => {
    const s = await paidSchool("starter");
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set student_limit=2 where institution_id=$1 and kind='paid'", [s.id]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    const ctx = await s.ctx();
    const a = await student(ctx);
    await student(ctx);
    expect(await expectCode(student(ctx), "forbidden")).toMatchObject({ messageKey: "error.planStudentLimit" });
    expect((await listStudents(ctx, {})).total).toBe(2);
    await setStudentStatus(ctx, a.personId, { status: "withdrawn", effectiveDate: ctx.today, reason: "moved away" });
    await student(ctx);
    await expectCode(setStudentStatus(ctx, a.personId, { status: "active", effectiveDate: ctx.today, reason: "came back" }), "forbidden");
  });

  it("a module outside the plan is view-only; its records stay and can't be switched on again", async () => {
    const s = await school();
    let ctx = await s.ctx();
    await updateInstitutionSettings(ctx, { modules: { library: true } });
    ctx = await s.ctx();
    await createTitle(ctx, { requestKey: randomUUID(), title: "Khmer folk tales" });
    const preview = await previewPlanChange(ctx, { planId: plans.starter.id, interval: "month" });
    expect(preview.viewOnly).toContain("library");
    expect(preview.viewOnly).not.toContain("gradebook");
    const { invoiceId } = await choose(ctx, "starter");
    await pay(invoiceId!, "25.00", ctx.plan.today);
    await pass(s.id, 30);
    ctx = await s.ctx();
    expect((await listTitles(ctx, {})).rows).toHaveLength(1);
    expect(await expectCode(createTitle(ctx, { requestKey: randomUUID(), title: "Another" }), "forbidden")).toMatchObject({ messageKey: "error.planModule" });
    await student(ctx); // core modules go on
    await updateInstitutionSettings(ctx, { modules: { library: false } });
    await expectCode(updateInstitutionSettings(await s.ctx(), { modules: { library: true } }), "forbidden");
  });
});

describe("upgrade, downgrade and renewal", () => {
  it("an upgrade is charged for the days left and starts when paid", async () => {
    const s = await paidSchool("starter");
    await pass(s.id, 10);
    const ctx = await s.ctx();
    const total = 1 + Math.round((Date.parse(ctx.plan.endsOn!) - Date.parse(ctx.plan.startsOn!)) / 86_400_000);
    const up = await previewPlanChange(ctx, { planId: plans.growth.id, interval: "month" });
    expect(up).toMatchObject({ kind: "upgrade", proration: { days: total - 10, of: total } });
    const { invoiceId } = await choose(ctx, "growth");
    expect((await s.ctx()).plan.nameEn).toBe("Starter");
    await pay(invoiceId!, (up.amountMinor / 100).toFixed(2), ctx.plan.today);
    const after = await s.ctx();
    expect(after.plan).toMatchObject({ nameEn: "Growth", endsOn: ctx.plan.endsOn });
    // The renewal is for the upgraded plan at its full price.
    await pass(s.id, total - 10 - 5);
    await subscriptionTick(s.id);
    expect((await subscriptionOverview(await s.ctx())).openInvoice).toMatchObject({ purpose: "renewal", plan_name_en: "Growth", amount_minor: 7500 });
  });

  it("an unpaid upgrade lapses without changing the plan", async () => {
    const s = await paidSchool("starter", "year");
    const { invoiceId } = await choose(await s.ctx(), "growth", "year");
    await pass(s.id, 15);
    await subscriptionTick(s.id);
    expect((await subscriptionInvoice(await s.ctx(), invoiceId!)).invoice).toMatchObject({ status: "void", void_reason: "not_paid_in_time" });
    expect((await s.ctx()).plan.nameEn).toBe("Starter");
  });

  it("a smaller plan waits for the end of the paid period and can be undone", async () => {
    const s = await paidSchool("growth");
    let ctx = await s.ctx();
    expect((await choose(ctx, "starter")).kind).toBe("at_renewal");
    expect((await subscriptionOverview(ctx)).next?.nameEn).toBe("Starter");
    expect((await choose(ctx, "growth")).kind).toBe("keep");
    expect((await subscriptionOverview(ctx)).next).toBeNull();
    await choose(ctx, "starter");
    const end = ctx.plan.endsOn!;
    await pass(s.id, 25);
    await subscriptionTick(s.id);
    await subscriptionTick(s.id);
    ctx = await s.ctx();
    const o = await subscriptionOverview(ctx);
    expect(o.openInvoice).toMatchObject({ purpose: "renewal", plan_name_en: "Starter", amount_minor: 2500, period_start: addDays(end, 1 - 25) });
    expect(o.invoices.filter((v) => v.purpose === "renewal")).toHaveLength(1);
    await pay(o.openInvoice!.id, "25.00", ctx.plan.today);
    expect((await s.ctx()).plan.nameEn).toBe("Growth"); // still what was paid for
    await pass(s.id, 10);
    expect((await s.ctx()).plan).toMatchObject({ nameEn: "Starter", state: "active" });
  });

  it("moving to Free at renewal needs no invoice", async () => {
    const s = await paidSchool("starter");
    await choose(await s.ctx(), "free");
    await pass(s.id, 20);
    await subscriptionTick(s.id);
    await pass(s.id, 15);
    await subscriptionTick(s.id);
    expect((await s.ctx()).plan).toMatchObject({ kind: "free", state: "active" });
    expect((await subscriptionOverview(await s.ctx())).openInvoice).toBeNull();
  });

  it("a renewal paid in the grace days leaves no gap; paid later it starts that day", async () => {
    for (const [late, gap] of [[5, false], [40, true]] as const) {
      const s = await paidSchool("starter");
      await pass(s.id, 25);
      await subscriptionTick(s.id);
      await pass(s.id, 10 + late);
      const ctx = await s.ctx();
      expect(ctx.plan.state).toBe(gap ? "read_only" : "grace");
      const inv = (await subscriptionOverview(ctx)).openInvoice!;
      const r = await pay(inv.id, "25.00", ctx.plan.today);
      expect(r.startsOn).toBe(gap ? ctx.plan.today : addDays(ctx.plan.endsOn!, 1));
      expect((await s.ctx()).plan.state).toBe("active");
    }
  });

  it("not renewing cancels the renewal invoice and keeps what was paid for", async () => {
    const s = await paidSchool("starter");
    await pass(s.id, 25);
    await subscriptionTick(s.id);
    const ctx = await s.ctx();
    await setRenewal(ctx, false);
    await subscriptionTick(s.id);
    expect((await subscriptionOverview(ctx)).openInvoice).toBeNull();
    expect((await s.ctx()).plan.state).toBe("active");
    await setRenewal(ctx, true);
    expect((await subscriptionOverview(ctx)).openInvoice?.purpose).toBe("renewal");
  });
});

describe("the platform operator", () => {
  it("is the only one who can record money or change plans", async () => {
    const s = await school();
    const { invoiceId } = await choose(await s.ctx(), "starter");
    await expectCode(recordEntry(owner, { invoiceId, kind: "payment", amount: "25.00", method: "cash", receivedOn: "2026-01-01", requestKey: key() }), "forbidden");
    for (const f of [allPlans(owner), operatorAccount(owner, s.id), operatorInstitutionList(owner), operatorInvoices(null), extendTrial(owner, {}), voidInvoice(owner, {}), savePlatformSettings(owner, {})]) await expectCode(f, "forbidden");
  });

  it("sees plan and counts, never a learner", async () => {
    const s = await school();
    await student(await s.ctx());
    const text = JSON.stringify([await operatorAccount(operator, s.id), await operatorInstitutionList(operator, { q: s.slug })]);
    expect(text).toContain('"students":1');
    expect(text).not.toContain("Learner");
  });

  it("a bounced transfer reopens the invoice, withdraws the period and keeps both records", async () => {
    const s = await school();
    await choose(await s.ctx(), "free");
    await pass(s.id, 40);
    const { invoiceId } = await choose(await s.ctx(), "starter");
    await pay(invoiceId!, "25.00", (await s.ctx()).plan.today);
    expect((await s.ctx()).plan.kind).toBe("paid");
    const [entry] = (await operatorInvoice(operator, invoiceId!)).entries;
    expect(await reverseEntry(operator, { entryId: entry.id, reason: "Transfer bounced" })).toEqual({ reopened: true });
    await expectCode(reverseEntry(operator, { entryId: entry.id, reason: "again" }), "conflict");
    const v = await operatorInvoice(operator, invoiceId!);
    expect(v.invoice).toMatchObject({ status: "open", settled_minor: 0 });
    expect(v.entries.map((e) => e.kind)).toEqual(["payment", "reversal"]);
    expect((await s.ctx()).plan.kind).toBe("free"); // back to what it had before
  });

  it("a credit lowers what is owed", async () => {
    const s = await school();
    const { invoiceId } = await choose(await s.ctx(), "starter");
    await expectCode(recordEntry(operator, { invoiceId, kind: "credit", amount: "5.00", requestKey: key() }), "validation");
    await recordEntry(operator, { invoiceId, kind: "credit", amount: "5.00", reason: "Goodwill", requestKey: key() });
    expect((await pay(invoiceId!, "20.00", (await s.ctx()).plan.today)).settled).toBe(true);
  });

  it("extends a trial, even after it ended, and grants complimentary use", async () => {
    const s = await school();
    await pass(s.id, 50);
    const today = (await s.ctx()).plan.today;
    await extendTrial(operator, { institutionId: s.id, endsOn: addDays(today, 10), reason: "Asked for more time" });
    expect((await s.ctx()).plan).toMatchObject({ kind: "trial", state: "active" });
    await grantComplimentary(operator, { institutionId: s.id, planId: null, endsOn: null, reason: "Pilot school" });
    expect((await s.ctx()).plan).toMatchObject({ kind: "complimentary", modules: null });
    await endComplimentary(operator, { institutionId: s.id, endsOn: today, reason: "Pilot over" });
    expect((await s.ctx()).plan).toMatchObject({ state: "active", endsOn: today });
  });

  it("a price change reaches new customers at once and paying ones only at an announced renewal", async () => {
    const s = await paidSchool("campus");
    const p = plans.campus;
    const edit = { id: p.id, version: p.version, code: p.code, nameEn: p.name_en, nameKm: p.name_km, studentLimit: "10000", campusLimit: "10", allModules: true, currency: "USD", priceMonth: "220", priceYear: "2200", sort: "4", status: "offered" };
    await savePlan(operator, edit);
    await expectCode(savePlan(operator, edit), "conflict"); // someone edited it since
    expect((await previewPlanChange(await (await school()).ctx(), { planId: p.id, interval: "month" })).amountMinor).toBe(22000);
    await renewOnCurrentTerms(operator, s.id);
    expect((await subscriptionOverview(await s.ctx())).next?.nameEn).toBe("Campus");
    await pass(s.id, 25);
    await subscriptionTick(s.id);
    expect((await subscriptionOverview(await s.ctx())).openInvoice?.amount_minor).toBe(22000);
  });

  it("issued invoices can't be rewritten in the database", async () => {
    const s = await school();
    const { invoiceId } = await choose(await s.ctx(), "starter");
    await expect(systemQuery("update subscription_invoices set amount_minor=1 where id=$1", [invoiceId])).rejects.toThrow(/keeps issued/);
    await voidInvoice(operator, { invoiceId, reason: "Issued by mistake" });
    await expectCode(pay(invoiceId!, "25.00", (await s.ctx()).plan.today), "conflict");
  });
});
