// Phase 5 acceptance (spec section 8): "A school manages its TamDan subscription independently from
// student tuition. A plan change preserves authorized data access and export."
// Details are in tests/{subscriptions,integrations,integrations-screens,offline}.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { freshDb } from "../helpers";
import { codeOf, demoCtx, demoUser, personByNumber, sectionByName, TODAY } from "./helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery } from "@/server/db";
import { MODULES } from "@/lib/templates";
import { offeredPlans, previewPlanChange, subscriptionOverview } from "@/server/services/subscriptions";
import { operatorAccount, operatorInvoices, recordEntry, reverseEntry, operatorInvoice } from "@/server/services/platform-billing";
import { listInvoices, outstandingCsv } from "@/server/services/fees";
import { paymentsCsv } from "@/server/services/payments";
import { approveRun, listRuns, payrollCsv, submitRun } from "@/server/services/payroll";
import { attendanceReportCsv, classListCsv } from "@/server/services/reports";
import { stockCsv } from "@/server/services/inventory";
import { participantsCsv, listEvents } from "@/server/services/events";
import { listTitles, createTitle } from "@/server/services/library";
import { getStudent, listStudents, createStudent } from "@/server/services/students";
import { endMembership, listMembers } from "@/server/services/members";
import type { WorkspaceCtx } from "@/server/access/context";

const S = "sunrise-demo";
const as = (who: string) => demoCtx(who, S, TODAY);
const operator = () => demoUser("platform.operator");

/** Everything the people of Sunrise can take out: name → row count of the file. */
async function exportsNow(): Promise<Record<string, number>> {
  const owner = await as("sunrise.owner");
  const finance = await as("sunrise.finance");
  const run = (await listRuns(owner)).find((r) => r.status === "approved")!;
  const event = (await listEvents(owner, {})).rows[0];
  const files: Record<string, Promise<{ csv: string }>> = {
    classList: classListCsv(owner, await sectionByName(S, "Grade 7A")),
    attendance: attendanceReportCsv(owner, { from: "2026-12-01", to: "2026-12-31" }),
    fees: outstandingCsv(finance),
    payments: paymentsCsv(finance, { from: "2026-01-01", to: "2027-12-31" }),
    payroll: payrollCsv(owner, run.id),
    stock: stockCsv(owner),
    participants: participantsCsv(owner, event.id),
  };
  const out: Record<string, number> = {};
  for (const [k, f] of Object.entries(files)) out[k] = (await f).csv.split("\n").length;
  return out;
}
/** What each person sees, as counts. */
async function viewsNow() {
  const owner = await as("sunrise.owner");
  return {
    students: (await listStudents(owner, {})).total,
    titles: (await listTitles(owner, {})).total,
    invoices: (await listInvoices(await as("sunrise.finance"), {})).total,
    learner: (await getStudent(owner, await personByNumber(S, "S-001"))).display_name,
  };
}
async function setPlan(modules: string[] | null, ended: boolean) {
  await systemQuery("alter table subscription_periods disable trigger keep_issued");
  await systemQuery(
    "update subscription_periods set modules=$2, starts_on='2020-01-01', ends_on=case when $3 then date '2020-12-31' else current_date + 300 end where kind='paid' and institution_id=(select id from institutions where slug=$1)",
    [S, modules, ended],
  );
  await systemQuery("update subscription_periods set starts_on='2019-01-01', ends_on='2019-02-01' where kind='trial' and institution_id=(select id from institutions where slug=$1)", [S]);
  await systemQuery("alter table subscription_periods enable trigger keep_issued");
}

describe("acceptance · phase 5", () => {
  let before: { files: Record<string, number>; views: Awaited<ReturnType<typeof viewsNow>> };
  beforeAll(async () => {
    await freshDb();
    await seedDemo({ today: TODAY });
    // Payroll needs two people: HR submits the demo run and the owner approves it.
    const owner = await as("sunrise.owner");
    const run = (await listRuns(owner))[0];
    const version = async () => (await listRuns(owner)).find((r) => r.id === run.id)!.version;
    if (run.status === "draft") await submitRun(await as("sunrise.hr"), run.id, { version: await version() });
    if (run.status !== "approved") await approveRun(owner, run.id, { version: await version() });
    before = { files: await exportsNow(), views: await viewsNow() };
  });

  it("what a school pays TamDan and what learners pay the school never mix", async () => {
    const owner = await as("sunrise.owner");
    const finance = await as("sunrise.finance");
    const own = (await subscriptionOverview(owner)).invoices.map((v) => v.number);
    const tuition = (await listInvoices(finance, {})).rows.map((v) => v.number);
    expect(own.length && tuition.length).toBeTruthy();
    expect(own.every((n) => n.startsWith("TD-")) && tuition.every((n) => n.startsWith("INV-"))).toBe(true);
    expect((await paymentsCsv(finance, { from: "2026-01-01", to: "2027-12-31" })).csv).not.toContain("TD-");
    // The school's own finance officer and director have nothing to do with the TamDan plan.
    expect(await codeOf(subscriptionOverview(finance))).toBe("forbidden");
    expect(await codeOf(subscriptionOverview(await as("sunrise.director")))).toBe("forbidden");
    // And the operator sees no tuition.
    const seen = JSON.stringify([await operatorInvoices(await operator(), { filter: "all" }), await operatorAccount(await operator(), owner.institution.id)]);
    expect(seen).not.toContain("INV-");
    expect(seen).not.toContain("Chanthy");
  });

  it("after a change to a small plan everyone still sees and exports everything", async () => {
    await setPlan([], false);
    expect({ files: await exportsNow(), views: await viewsNow() }).toEqual(before);
    const owner = await as("sunrise.owner");
    expect(await codeOf(createTitle(owner, { requestKey: crypto.randomUUID(), title: "New" }))).toBe("forbidden");
    await createStudent(owner, { studentNumber: "S-950", displayName: "Core Demo", campusId: (await systemQuery<{ id: string }>("select id from campuses where institution_id=$1", [owner.institution.id]))[0].id, enrollmentDate: TODAY });
    await systemQuery("update student_profiles set status='withdrawn' where student_number='S-950'");
  });

  it("read-only: nothing changes, everything can be read and exported, and access can be ended", async () => {
    await setPlan(null, true);
    const owner = await as("sunrise.owner");
    expect(owner.plan.state).toBe("read_only");
    const files = await exportsNow();
    expect(files).toEqual(before.files);
    const guard = async (ctx: WorkspaceCtx) => codeOf(createStudent(ctx, { studentNumber: "S-951", displayName: "No", campusId: (await systemQuery<{ id: string }>("select id from campuses where institution_id=$1", [ctx.institution.id]))[0].id, enrollmentDate: TODAY }));
    expect(await guard(owner)).toBe("forbidden");
    expect(await guard(await as("sunrise.registrar"))).toBe("forbidden");
    const librarian = (await listMembers(owner)).find((m) => m.display_name === "Phalla Demo")!;
    await endMembership(owner, librarian.membership_id);
    await expect(as("sunrise.librarian")).rejects.toThrow(/no access/);
  });

  it("no table of a school module escapes the plan guard", async () => {
    const guarded = await systemQuery<{ t: string }>("select distinct c.relname as t from pg_trigger g join pg_class c on c.oid=g.tgrelid where g.tgname='plan_guard'");
    const tenant = await systemQuery<{ t: string }>("select table_name as t from information_schema.columns where table_schema='public' and column_name='institution_id'");
    const open = tenant.map((r) => r.t).filter((t) => !guarded.some((g) => g.t === t)).sort();
    // A new table must be added to the guard or, with a reason, to this list.
    expect(open).toEqual(
      [
        "api_key_usage", "audit_events", "contact_consent_events", "contact_preferences", "contact_verifications", "inbox_items", "message_attempts", "subscription_entries",
        "telegram_links", // one-time links a person makes for their own account
        "feedback", // about TamDan, also from a read-only workspace
        "institution_verifications", // about who the institution is, not about its plan
        "custom_plan_requests", "plans", // choosing a plan must work in a read-only workspace
        "subscription_events", "subscription_invoices", "subscription_periods", "subscriptions", "webhook_deliveries", "webhook_events",
      ].sort(),
    );
    const args = await systemQuery<{ m: string }>("select distinct split_part(encode(g.tgargs, 'escape'), '\\000', 1) as m from pg_trigger g where g.tgname='plan_guard'");
    expect(args.map((a) => a.m).filter((m) => m !== "core" && !(MODULES as readonly string[]).includes(m))).toEqual([]);
  });

  it("a payment taken back and recorded again leaves a complete trail", async () => {
    const op = await operator();
    const mekong = await demoCtx("mekong.owner", "mekong-demo");
    const open = (await subscriptionOverview(mekong)).openInvoice!;
    const key = "acceptance-payment-1";
    const pay = () => recordEntry(op, { invoiceId: open.id, kind: "payment", amount: "15.00", method: "cash", receivedOn: mekong.plan.today, requestKey: key });
    expect((await pay()).settled).toBe(true);
    await pay();
    const { entries } = await operatorInvoice(op, open.id);
    expect(entries).toHaveLength(1);
    expect(await reverseEntry(op, { entryId: entries[0].id, reason: "Counted wrong" })).toEqual({ reopened: true });
    expect((await demoCtx("mekong.owner", "mekong-demo")).plan).toMatchObject({ kind: "paid", state: "active" }); // the period before is untouched
    expect((await operatorInvoice(op, open.id)).entries.map((e) => e.kind)).toEqual(["payment", "reversal"]);
  });

  it("prices come from the plans, and the preview says what will be view-only", async () => {
    const plans = await offeredPlans();
    expect(plans.map((p) => [p.code, p.price_month_minor, p.price_year_minor])).toEqual([["free", 0, 0], ["starter", 500, 5000], ["growth", 1500, 15000], ["campus", 4000, 40000]]);
    const c = await previewPlanChange(await as("sunrise.owner"), { planId: plans[1].id, interval: "month" });
    expect(c.viewOnly).toEqual(expect.arrayContaining(["fees", "library", "messaging", "integrations"]));
    expect(c.viewOnly).not.toContain("gradebook");
  });
});
