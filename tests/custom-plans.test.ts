// Prices from USD 5 and custom plans: asked for by an owner, made by the operator, seen by one institution.
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { systemQuery } from "@/server/db";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";
import { choosePlan, offeredPlans, plansFor, previewPlanChange, requestCustomPlan, subscriptionInvoice, subscriptionOverview, withdrawCustomRequest } from "@/server/services/subscriptions";
import { allPlans, customPlanDraft, declineCustomRequest, getPlan, grantComplimentary, openCustomRequests, recordEntry, savePlan } from "@/server/services/platform-billing";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

let owner: UserRow;
let operator: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let n = 0;
const want = { students: "12000", campuses: "14", interval: "year", note: "Library and transport" };
const plan = (institutionId: string | null, extra: Record<string, unknown> = {}) => ({
  id: null, institutionId, code: `custom-${++n}`, nameEn: "Custom", studentLimit: "12000", campusLimit: "14", allModules: true, currency: "USD", priceMonth: "90", priceYear: "900", sort: "10", status: "offered", ...extra,
});

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Custom Owner");
  operator = await makeUser("Custom Operator");
  await systemQuery("update users set is_platform_operator=true where id=$1", [operator.id]);
  operator = { ...operator, is_platform_operator: true };
});
beforeEach(async () => {
  const [x, y] = [`ask-${++n}`, `other-${n}`];
  await makeInstitution(owner, x);
  await makeInstitution(owner, y);
  a = await ctxFor(owner, x);
  b = await ctxFor(owner, y);
});

describe("starting prices", () => {
  it("begin at USD 5 a month, and the change leaves an operator's own prices alone", async () => {
    expect((await offeredPlans()).map((p) => p.price_month_minor)).toEqual([0, 500, 1500, 4000]);
    const sql = readFileSync("db/migrations/0013_prices_and_custom_plans.sql", "utf8").split(";")[0].replace(/^\s*--.*$/gm, "");
    await systemQuery("update plans set price_month_minor=2500, price_year_minor=25000 where code='starter'");
    await systemQuery("update plans set price_month_minor=7000, price_year_minor=75000 where code='growth'");
    await systemQuery(sql);
    const now = await offeredPlans();
    expect(now.map((p) => p.price_month_minor)).toEqual([0, 500, 7000, 4000]);
    await systemQuery("update plans set price_month_minor=1500, price_year_minor=15000 where code='growth'");
  });
});

describe("custom plans", () => {
  it("go from a request to a private plan that is chosen and paid like any other", async () => {
    const { id } = await requestCustomPlan(a, want);
    expect((await subscriptionOverview(a)).customRequest).toMatchObject({ id, status: "open", students: 12000, campuses: 14, billing_interval: "year" });
    expect(await openCustomRequests(operator, a.institution.id)).toMatchObject([{ id, note: "Library and transport", institution_id: a.institution.id }]);
    const draft = await customPlanDraft(operator, a.institution.id);
    expect(draft).toMatchObject({ code: `custom-${a.institution.slug}`, request: { id } });

    const p = await savePlan(operator, plan(a.institution.id, { code: draft.code }));
    const o = await subscriptionOverview(a);
    expect(o.customRequest).toMatchObject({ status: "offered", plan_id: p.id });
    expect(o.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["custom_requested", "custom_offered"]));
    expect(await openCustomRequests(operator, a.institution.id)).toEqual([]);
    expect((await plansFor(a))[0].id).toBe(p.id); // first in the list
    const mails = await systemQuery("select 1 from dev_outbox where subject='mail.subCustom.subject' and link like $1", [`%/w/${a.institution.slug}/%`]);
    expect(mails).toHaveLength(1);

    const c = await previewPlanChange(a, { planId: p.id, interval: "year" });
    expect(c).toMatchObject({ kind: "invoice", amountMinor: 90000 });
    const r = await choosePlan(a, { planId: p.id, interval: "year", requestKey: "custom-choice-1", expected: { kind: c.kind, amountMinor: c.amountMinor, startsOn: c.startsOn } });
    const { invoice } = await subscriptionInvoice(a, r.invoiceId!);
    expect(invoice).toMatchObject({ amount_minor: 90000, student_limit: 12000, campus_limit: 14, modules: null });
    expect(await recordEntry(operator, { invoiceId: invoice.id, kind: "payment", amount: "900.00", method: "bank_transfer", receivedOn: a.plan.today, requestKey: "custom-pay-1" })).toMatchObject({ settled: true });
  });

  it("are invisible to everyone else, also by direct address", async () => {
    const p = await savePlan(operator, plan(a.institution.id));
    expect((await offeredPlans()).some((x) => x.id === p.id)).toBe(false);
    expect((await plansFor(b)).some((x) => x.id === p.id)).toBe(false);
    await expectCode(previewPlanChange(b, { planId: p.id, interval: "month" }), "not_found");
    await expectCode(choosePlan(b, { planId: p.id, interval: "month", requestKey: "stolen-plan-1", expected: { kind: "invoice", amountMinor: 9000, startsOn: b.plan.today } }), "not_found");
    await expectCode(grantComplimentary(operator, { institutionId: b.institution.id, planId: p.id, endsOn: null, reason: "wrong school" }), "validation");
    // The database refuses too, whatever the code asks for.
    expect(await ctxTx(b, async (tx) => (await tx.query("select 1 from plans where id=$1", [p.id])).rows)).toEqual([]);
    expect(await ctxTx(a, async (tx) => (await tx.query("select 1 from plans where id=$1", [p.id])).rows)).toHaveLength(1);
    await requestCustomPlan(a, want);
    expect(await ctxTx(b, async (tx) => (await tx.query("select 1 from custom_plan_requests")).rows)).toEqual([]);
    await expect(ctxTx(a, (tx) => tx.query("update custom_plan_requests set status='withdrawn', closed_at=now()"))).rejects.toThrow(/permission denied/);
  });

  it("stay hidden while a draft, and answer the request when offered", async () => {
    await requestCustomPlan(a, want);
    const d = plan(a.institution.id, { status: "draft" });
    const { id } = await savePlan(operator, d);
    expect((await plansFor(a)).some((x) => x.id === id)).toBe(false);
    expect((await subscriptionOverview(a)).customRequest!.status).toBe("open");
    await savePlan(operator, { ...d, id, version: 1, status: "offered", institutionId: b.institution.id }); // who it is for can't be changed
    expect((await getPlan(operator, id)).institution_id).toBe(a.institution.id);
    expect((await subscriptionOverview(a)).customRequest).toMatchObject({ status: "offered", plan_id: id });
    await savePlan(operator, { ...d, id, version: 2, status: "offered", priceMonth: "80" }); // an edit is not a second offer
    expect((await subscriptionOverview(a)).events.filter((e) => e.kind === "custom_offered")).toHaveLength(1);
    expect((await allPlans(operator)).find((x) => x.id === id)).toMatchObject({ institution_name: a.institution.name, institutions: 0 });
  });

  it("one request waits at a time; it can be withdrawn or declined with a reason", async () => {
    const first = await requestCustomPlan(a, want);
    await expectCode(requestCustomPlan(a, want), "conflict");
    await expectCode(withdrawCustomRequest(b, first.id), "not_found");
    await withdrawCustomRequest(a, first.id);
    expect((await subscriptionOverview(a)).customRequest).toBeNull();
    await expectCode(declineCustomRequest(operator, { requestId: first.id, reason: "Too late" }), "conflict");
    const second = await requestCustomPlan(a, want);
    await expectCode(declineCustomRequest(operator, { requestId: second.id, reason: "" }), "validation");
    await declineCustomRequest(operator, { requestId: second.id, reason: "Campus already fits" });
    expect((await subscriptionOverview(a)).customRequest).toMatchObject({ status: "declined", reply: "Campus already fits" });
    await requestCustomPlan(a, want); // asking again is allowed
  });

  it("refuse bad numbers and people without the right", async () => {
    for (const bad of [{ students: "0" }, { students: "" }, { students: "12.5" }, { campuses: "-1" }, { interval: "week" }, { note: "x".repeat(1001) }]) await expectCode(requestCustomPlan(a, { ...want, ...bad }), "validation");
    const director = await makeUser("Custom Director");
    const invite = await createInvitation(a, { email: director.email, role: "director" });
    await acceptInvitation(director, tokenOf(invite.link));
    const ctx = await ctxFor(director, a.institution.slug);
    await expectCode(requestCustomPlan(ctx, want), "forbidden");
    await expectCode(plansFor(ctx), "forbidden");
    await expectCode(openCustomRequests(owner), "forbidden");
    await expectCode(customPlanDraft(owner, a.institution.id), "forbidden");
    await expectCode(savePlan(owner, plan(a.institution.id)), "forbidden");
  });

  it("can be asked for when the workspace is read-only", async () => {
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set starts_on=starts_on-60, ends_on=ends_on-60 where institution_id=$1", [a.institution.id]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    const ctx = await ctxFor(owner, a.institution.slug);
    expect(ctx.plan.state).toBe("read_only");
    await requestCustomPlan(ctx, want);
  });
});
