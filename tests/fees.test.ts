// P3-3: fee plans, scholarships, invoices, adjustments, the learner account and the overview.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { billingStudent, nextDocumentNumber } from "@/server/services/finance-core";
import { addGuardianLink, createStudent, enroll, getStudent, setGuardianVisibility, setStudentStatus } from "@/server/services/students";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createPeriod, createProgram, createSection } from "@/server/services/academics";
import {
  adjustInvoice,
  archiveScholarship,
  awardScholarship,
  copyPlan,
  createPlan,
  createScholarship,
  deleteDraftPlan,
  endAward,
  financeOverview,
  findBillable,
  getFinanceSettings,
  getInvoice,
  getLearnerAccount,
  getPlan,
  issueBatch,
  issueSingle,
  listAwards,
  listInvoices,
  listPlans,
  outstandingCsv,
  previewBatch,
  previewSingle,
  saveFinanceSettings,
  searchLearners,
  setPlanStatus,
  updatePlan,
  updateScholarship,
  voidInvoice,
} from "@/server/services/fees";
import { seedFees } from "@/server/dev/seed-fees";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

const TODAY = "2026-12-21";
const SLUG = "alpha-fees";
let ownerUser: UserRow;
let owner: WorkspaceCtx;
let fin: WorkspaceCtx; // finance officer, whole institution
let finUser: UserRow;
let finNorth: WorkspaceCtx; // finance officer, second campus only
let b: WorkspaceCtx;
let main: string;
let north: string;
let sectionId: string;
let programId: string;
let sB: string;
let n = 0;

const key = () => `key-${randomUUID()}`;
const student = async (name = "Learner", campusId = main) => (await createStudent(owner, { studentNumber: `S-${++n}`, displayName: `${name} ${n}`, campusId, birthDate: "2014-01-01" })).personId;

/** A person with a login and one role, linked to an existing person record when given. */
async function member(ctx: WorkspaceCtx, name: string, role: string, opts: { campusId?: string; personId?: string } = {}) {
  const u = await makeUser(name);
  const inst = ctx.institution.id;
  const personId = opts.personId ?? (await systemQuery<{ id: string }>("insert into people (institution_id, display_name) values ($1,$2) returning id", [inst, name]))[0].id;
  await systemQuery("update people set user_id=$2 where id=$1", [personId, u.id]);
  const [m] = await systemQuery<{ id: string }>("insert into memberships (institution_id, user_id, person_id) values ($1,$2,$3) returning id", [inst, u.id, personId]);
  await systemQuery("insert into role_grants (institution_id, membership_id, role, campus_id, source) values ($1,$2,$3,$4,'manual')", [inst, m.id, role, opts.campusId ?? null]);
  return { user: u, personId, ctx: () => ctxFor(u, ctx.institution.slug, TODAY) };
}

const planInput = (over: Record<string, unknown> = {}) => ({
  name: "Term 1 fees",
  currency: "USD",
  items: [
    { label: "Tuition", amount: "300.00", scholarshipApplies: true },
    { label: "Books", amount: "50.01", scholarshipApplies: false },
  ],
  installments: [
    { dueDate: "2026-12-01", percent: "33.34" },
    { dueDate: "2027-01-15", percent: "33.33" },
    { dueDate: "2027-02-15", percent: "33.33" },
  ],
  ...over,
});
async function activePlan(over: Record<string, unknown> = {}, ctx = fin) {
  const { id } = await createPlan(ctx, planInput(over));
  await setPlanStatus(ctx, id, "active", 1);
  return id;
}
async function bill(planId: string, personIds: string[], ctx = fin, requestKey = key()) {
  const p = await previewBatch(ctx, { planId, personIds });
  return issueBatch(ctx, { planId, personIds, previewHash: p.hash, requestKey });
}
const singleInput = (personId: string, over: Record<string, unknown> = {}) => ({
  personId,
  description: "School trip",
  currency: "USD",
  items: [{ label: "Trip", amount: "100", scholarshipApplies: true }],
  installments: [{ dueDate: "2026-12-10", percent: "100" }],
  awardIds: [],
  ...over,
});
async function single(personId: string, over: Record<string, unknown> = {}, ctx = fin) {
  const input = singleInput(personId, over);
  const p = await previewSingle(ctx, input);
  return issueSingle(ctx, input, { previewHash: p.hash, requestKey: key() });
}

async function pay(personId: string, invoiceId: string, amount: number, currency = "USD", receivedOn = "2026-12-15") {
  return ctxTx(fin, async (tx) => {
    const st = await billingStudent(tx, fin, personId);
    const { rows } = await tx.query<{ id: string }>(
      `insert into payments (institution_id, receipt_number, person_id, campus_id, currency, amount_minor, method, received_on, snapshot, request_key, recorded_by)
       values ($1,$2,$3,$4,$5,$6,'cash',$7,'{}',$8,$9) returning id`,
      [fin.institution.id, await nextDocumentNumber(tx, fin.institution.id, "receipt"), personId, st.campus_id, currency, amount, receivedOn, key(), fin.user.id],
    );
    await tx.query("insert into payment_allocations (institution_id, payment_id, invoice_id, person_id, currency, amount_minor) values ($1,$2,$3,$4,$5,$6)", [fin.institution.id, rows[0].id, invoiceId, personId, currency, amount]);
    return rows[0].id;
  });
}
const reverse = (paymentId: string) =>
  ctxTx(fin, async (tx) =>
    tx.query("insert into payment_reversals (institution_id, number, payment_id, reason, reversed_on, reversed_by) values ($1,$2,$3,'typed wrong',$4,$5)", [
      fin.institution.id,
      await nextDocumentNumber(tx, fin.institution.id, "reversal"),
      paymentId,
      TODAY,
      fin.user.id,
    ]),
  );
const fieldsOf = async (p: Promise<unknown>) => ((await expectCode(p, "validation")) as { fields?: Record<string, string> }).fields ?? {};
const keyOf = async (p: Promise<unknown>, code: string) => ((await expectCode(p, code)) as { messageKey: string }).messageKey;
const count = async (table: string) => (await systemQuery<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;

beforeAll(async () => {
  await freshDb();
  ownerUser = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(ownerUser, SLUG);
  await makeInstitution(ownerB, "beta-fees");
  await systemQuery(`update institutions set modules = modules || '{"fees": true}'`);
  owner = await ctxFor(ownerUser, SLUG, TODAY);
  b = await ctxFor(ownerB, "beta-fees", TODAY);
  main = (await listCampuses(owner))[0].id;
  await addCampus(owner, "North");
  north = (await listCampuses(owner)).find((c) => c.id !== main)!.id;
  const f = await member(owner, "Finance Officer", "finance_officer");
  finUser = f.user;
  fin = await f.ctx();
  finNorth = await (await member(owner, "North Finance", "finance_officer", { campusId: north })).ctx();
  sB = (await createStudent(b, { studentNumber: "S-1", displayName: "Beta Learner", campusId: (await listCampuses(b))[0].id })).personId;
  const period = await createPeriod(owner, { name: "Year", kind: "year", startDate: "2026-09-01", endDate: "2027-07-31" });
  programId = (await createProgram(owner, { name: "Grade 7", code: "G7", kind: "grade" }))!.id;
  sectionId = (await createSection(owner, { name: "7A", kind: "homeroom", campusId: main, periodId: period.id, programId, capacity: 40 })).id;
});

describe("fee plans", () => {
  it("needs percentages of exactly 100% and refuses bad amounts and dates", async () => {
    const shares = (...p: string[]) => ({ installments: p.map((percent, i) => ({ dueDate: `2027-0${i + 1}-01`, percent })) });
    expect(await fieldsOf(createPlan(fin, planInput(shares("33.33", "33.33", "33.33"))))).toEqual({ installments: "fees.error.percentTotal" });
    expect(await fieldsOf(createPlan(fin, planInput(shares("60", "40.01"))))).toEqual({ installments: "fees.error.percentTotal" });
    expect(await fieldsOf(createPlan(fin, planInput(shares("0", "100"))))).toEqual({ "installments.0.percent": "fees.error.percent" });
    expect(await fieldsOf(createPlan(fin, planInput({ installments: [] })))).toEqual({ installments: "fees.error.dateRequired" });
    expect(await fieldsOf(createPlan(fin, planInput({ installments: Array.from({ length: 13 }, (_, i) => ({ dueDate: `2027-01-${i + 10}`, percent: "7" })) })))).toMatchObject({ installments: "fees.error.tooManyDates" });
    expect(
      await fieldsOf(
        createPlan(
          fin,
          planInput({
            installments: [
              { dueDate: "2027-01-01", percent: "50" },
              { dueDate: "2027-01-01", percent: "50" },
            ],
          }),
        ),
      ),
    ).toEqual({ "installments.1.dueDate": "fees.error.duplicateDate" });
    expect(await fieldsOf(createPlan(fin, planInput({ installments: [{ dueDate: "2027-02-31", percent: "100" }] })))).toEqual({ "installments.0.dueDate": "v.date" });
    expect(await fieldsOf(createPlan(fin, planInput({ items: [{ label: "", amount: "1,5", scholarshipApplies: true }] })))).toEqual({ "items.0.label": "v.required", "items.0.amount": "fees.error.amount" });
    expect(await fieldsOf(createPlan(fin, planInput({ items: [{ label: "Tuition", amount: "10.005", scholarshipApplies: true }] })))).toEqual({ "items.0.amount": "fees.error.amount" });
    expect(await fieldsOf(createPlan(fin, planInput({ items: [] })))).toEqual({ items: "fees.error.itemRequired" });
  });

  it("moves draft → active → archived only, and can be edited until the first invoice", async () => {
    const { id } = await createPlan(fin, planInput({ currency: "" }));
    expect(await getPlan(fin, id)).toMatchObject({ status: "draft", currency: "USD", total_minor: 35001, locked: false });
    await expectCode(setPlanStatus(fin, id, "archived", 1), "conflict");
    await expectCode(previewBatch(fin, { planId: id, personIds: [await student()] }), "conflict");
    await setPlanStatus(fin, id, "active", 1);
    await updatePlan(fin, id, planInput({ items: [{ label: "Tuition", amount: "200", scholarshipApplies: true }] }), 2);
    expect((await getPlan(fin, id)).total_minor).toBe(20000);
    expect(await keyOf(updatePlan(fin, id, planInput(), 2), "conflict")).toBe("fees.error.planChanged");
    await setPlanStatus(fin, id, "archived", 3);
    await expectCode(updatePlan(fin, id, planInput(), 4), "conflict");
    await expectCode(setPlanStatus(fin, id, "active", 4), "conflict");
    await expectCode(deleteDraftPlan(fin, id), "conflict");
    const d = await createPlan(fin, planInput());
    await deleteDraftPlan(fin, d.id);
    await expectCode(getPlan(fin, d.id), "not_found");
  });

  it("locks items and schedule after billing; a copy is a new draft", async () => {
    const id = await activePlan();
    await bill(id, [await student()]);
    expect((await getPlan(fin, id)).locked).toBe(true);
    expect(await keyOf(updatePlan(fin, id, planInput({ items: [{ label: "Tuition", amount: "1", scholarshipApplies: true }] }), 2), "conflict")).toBe("fees.error.planLocked");
    expect(await keyOf(updatePlan(fin, id, planInput({ installments: [{ dueDate: "2027-01-15", percent: "100" }] }), 2), "conflict")).toBe("fees.error.planLocked");
    expect(await keyOf(updatePlan(fin, id, { name: "x", currency: "KHR" }, 2), "conflict")).toBe("fees.error.planLocked");
    await updatePlan(fin, id, { name: "Term 1 fees (renamed)" }, 2);
    expect(await getPlan(fin, id)).toMatchObject({ name: "Term 1 fees (renamed)", total_minor: 35001 });
    const c = await copyPlan(fin, id, "Term 1 fees (copy)");
    const copy = await getPlan(fin, c.id);
    expect(copy).toMatchObject({ status: "draft", total_minor: 35001, locked: false, billed: 0 });
    expect(copy.installments.map((s) => s.shareBp)).toEqual([3334, 3333, 3333]);
    await updatePlan(fin, c.id, planInput({ items: [{ label: "Tuition", amount: "1", scholarshipApplies: true }] }), 1);
    expect((await getPlan(fin, id)).total_minor).toBe(35001);
  });
});

describe("billing a plan", () => {
  it("issues exactly what the preview showed, with an exact split", async () => {
    const id = await activePlan();
    const [x, y] = [await student(), await student()];
    const sch = await createScholarship(fin, { name: `Half ${randomUUID()}`, kind: "percent", percent: "50" });
    await awardScholarship(fin, { scholarshipId: sch.id, personId: y, startDate: "2026-12-01", reason: "Merit" });
    const p = await previewBatch(fin, { planId: id, personIds: [x, y] });
    expect(p).toMatchObject({ toBill: 2, alreadyBilled: 0, inactive: 0, totalMinor: 35001 + 20001 });
    const r = await issueBatch(fin, { planId: id, personIds: [y, x], previewHash: p.hash, requestKey: key() });
    expect(r).toMatchObject({ issued: 2, skipped: 0, repeated: false });
    for (const row of p.rows) {
      const acc = await getLearnerAccount(fin, row.student.person_id);
      const inv = await getInvoice(fin, acc.invoices[0].id);
      expect(inv.lines.map((l) => [l.kind, l.description, l.amount_minor])).toEqual(row.lines.map((l) => [l.kind, l.description, l.amountMinor]));
      expect(inv.invoice.installments).toEqual(row.installments);
      expect(inv.invoice.total_minor).toBe(row.totalMinor);
      expect(inv.invoice.installments.reduce((a, s) => a + s.amountMinor, 0)).toBe(row.totalMinor);
    }
    // 350.01 split 33.34 / 33.33 / 33.33: rounded down, the leftover cents go to the first dates.
    expect(p.rows.find((q) => q.student.person_id === x)!.installments.map((s) => s.amountMinor)).toEqual([11670, 11666, 11665]);
  });

  it("refuses a stale preview after the plan or an award changed, and writes nothing", async () => {
    const id = await activePlan();
    const x = await student();
    const p = await previewBatch(fin, { planId: id, personIds: [x] });
    await updatePlan(fin, id, planInput({ items: [{ label: "Tuition", amount: "301", scholarshipApplies: true }] }), 2);
    const before = await count("invoices");
    const e = (await expectCode(issueBatch(fin, { planId: id, personIds: [x], previewHash: p.hash, requestKey: key() }), "conflict")) as { messageKey: string; data?: unknown };
    expect(e).toMatchObject({ messageKey: "fees.error.previewStale", data: { stale: true } });
    const p2 = await previewBatch(fin, { planId: id, personIds: [x] });
    const sch = await createScholarship(fin, { name: `Tenth ${randomUUID()}`, kind: "percent", percent: "10" });
    await awardScholarship(fin, { scholarshipId: sch.id, personId: x, startDate: TODAY, reason: "Need" });
    expect(await keyOf(issueBatch(fin, { planId: id, personIds: [x], previewHash: p2.hash, requestKey: key() }), "conflict")).toBe("fees.error.previewStale");
    expect(await count("invoices")).toBe(before);
    // Changing the scholarship itself also makes the preview stale.
    const p3 = await previewBatch(fin, { planId: id, personIds: [x] });
    await updateScholarship(fin, sch.id, { name: `Fifth ${randomUUID()}`, kind: "percent", percent: "20" });
    await expectCode(issueBatch(fin, { planId: id, personIds: [x], previewHash: p3.hash, requestKey: key() }), "conflict");
    expect((await bill(id, [x])).issued).toBe(1);
    expect((await getLearnerAccount(fin, x)).invoices[0].total_minor).toBe(24080);
  });

  it("a retry returns the first result; the same key for other learners is a conflict", async () => {
    const id = await activePlan();
    const [x, y, z] = [await student(), await student(), await student()];
    const p = await previewBatch(fin, { planId: id, personIds: [x, y] });
    const input = { planId: id, personIds: [x, y], previewHash: p.hash, requestKey: key() };
    const first = await issueBatch(fin, input);
    const before = await count("invoices");
    const again = await issueBatch(fin, input);
    expect(again).toEqual({ ...first, repeated: true });
    expect(await count("invoices")).toBe(before);
    expect(await keyOf(issueBatch(fin, { ...input, personIds: [x, y, z] }), "conflict")).toBe("fees.error.requestReused");
    expect(await keyOf(issueBatch(fin, { ...input, personIds: [x] }), "conflict")).toBe("fees.error.requestReused");
    expect(await keyOf(issueBatch(fin, { ...input, planId: await activePlan() }), "conflict")).toBe("fees.error.requestReused");
    // Two taps at the same time.
    const p2 = await previewBatch(fin, { planId: id, personIds: [z] });
    const twice = { planId: id, personIds: [z], previewHash: p2.hash, requestKey: key() };
    const [r1, r2] = await Promise.all([issueBatch(fin, twice), issueBatch(fin, twice)]);
    expect(r1.invoiceIds).toEqual(r2.invoiceIds);
    expect((await getLearnerAccount(fin, z)).invoices).toHaveLength(1);
  });

  it("skips learners already billed and inactive learners", async () => {
    const id = await activePlan();
    const [x, y, gone] = [await student(), await student(), await student()];
    await bill(id, [x]);
    await setStudentStatus(owner, gone, { status: "withdrawn", effectiveDate: TODAY, reason: "Moved" });
    const p = await previewBatch(fin, { planId: id, personIds: [x, y, gone] });
    expect(p).toMatchObject({ toBill: 1, alreadyBilled: 1, inactive: 1, totalMinor: 35001 });
    expect(p.rows.find((r) => r.student.person_id === x)).toMatchObject({ outcome: "already_billed", existing: { number: expect.stringMatching(/^INV-/) } });
    const input = { planId: id, personIds: [x, y, gone], previewHash: p.hash, requestKey: key() };
    expect(await issueBatch(fin, input)).toMatchObject({ issued: 1, skipped: 2 });
    expect(await issueBatch(fin, input)).toMatchObject({ issued: 1, skipped: 2, repeated: true });
    expect((await getLearnerAccount(fin, x)).invoices).toHaveLength(1);
    expect((await getLearnerAccount(fin, gone)).invoices).toHaveLength(0);
    expect(await keyOf(bill(id, [x, gone]), "conflict")).toBe("fees.error.nothingToBill");
  });

  it("finds learners by class, programme and name with billing details only", async () => {
    const x = await student("Findable");
    await enroll(owner, { personId: x, sectionId, startDate: "2026-09-01" });
    const keys = ["campus_id", "campus_name", "classes", "display_name", "local_name", "person_id", "status", "student_number"];
    for (const f of [{ sectionId }, { programId }, { q: "findable" }]) {
      const rows = await findBillable(fin, f);
      expect(rows.map((r) => r.person_id)).toEqual([x]);
      expect(rows[0].classes).toBe("7A");
      expect(Object.keys(rows[0]).sort()).toEqual(keys);
    }
    expect(await findBillable(fin, {})).toEqual([]);
    expect(await findBillable(finNorth, { sectionId })).toEqual([]);
  });

  it("limits a batch to 500 learners with a clear message", async () => {
    const id = await activePlan();
    expect(await keyOf(previewBatch(fin, { planId: id, personIds: Array.from({ length: 501 }, () => randomUUID()) }), "validation")).toBe("fees.error.tooManyLearners");
    expect(await keyOf(previewBatch(fin, { planId: id, personIds: [] }), "validation")).toBe("fees.error.noLearners");
  });
});

describe("scholarships", () => {
  it("caps scholarships at the charges they apply to and skips another currency", async () => {
    const id = await activePlan();
    const x = await student();
    const mk = async (input: Record<string, unknown>) => {
      const s = await createScholarship(fin, { name: `Sch ${randomUUID()}`, ...input });
      await awardScholarship(fin, { scholarshipId: s.id, personId: x, startDate: TODAY, reason: "Test" });
      return s.id;
    };
    await mk({ kind: "percent", percent: "60" });
    await mk({ kind: "fixed", amount: "200", currency: "USD" });
    await mk({ kind: "fixed", amount: "40000", currency: "KHR" });
    const [row] = (await previewBatch(fin, { planId: id, personIds: [x] })).rows;
    // 60% of 300 = 180, then only 120 of the 200 is left. Books don't allow scholarships.
    expect(row.lines.map((l) => l.amountMinor)).toEqual([30000, 5001, -18000, -12000]);
    expect(row.totalMinor).toBe(5001);
    expect(row.skippedAwards).toHaveLength(1);
  });

  it("changing or ending an award never touches issued invoices", async () => {
    const id = await activePlan();
    const [x, y] = [await student(), await student()];
    const sch = await createScholarship(fin, { name: `Keep ${randomUUID()}`, kind: "percent", percent: "50" });
    const a = await awardScholarship(fin, { scholarshipId: sch.id, personId: x, startDate: "2026-12-01", reason: "Merit" });
    const r = await bill(id, [x]);
    const before = await getInvoice(fin, r.invoiceIds[0]);
    await updateScholarship(fin, sch.id, { name: `Keep ${randomUUID()}`, kind: "percent", percent: "10" });
    expect(await keyOf(archiveScholarship(fin, sch.id), "conflict")).toBe("fees.error.scholarshipInUse");
    expect(await fieldsOf(endAward(fin, a.id, { endDate: "2026-12-20", reason: "" }))).toEqual({ reason: "v.required" });
    expect(await fieldsOf(endAward(fin, a.id, { endDate: "2026-11-29", reason: "x" }))).toEqual({ endDate: "fees.error.awardEndDate" });
    await endAward(fin, a.id, { endDate: "2026-12-20", reason: "Left the programme" });
    expect(await keyOf(endAward(fin, a.id, { endDate: "2026-12-20", reason: "again" }), "conflict")).toBe("fees.error.awardEnded");
    await awardScholarship(fin, { scholarshipId: sch.id, personId: y, startDate: "2026-12-01", reason: "Merit" });
    const after = await getInvoice(fin, r.invoiceIds[0]);
    expect(after.lines).toEqual(before.lines);
    expect(after.invoice.balance_minor).toBe(before.invoice.balance_minor);
    // The ended award no longer applies to a new invoice.
    const other = await activePlan({ name: "Term 2" });
    expect((await previewBatch(fin, { planId: other, personIds: [x] })).totalMinor).toBe(35001);
    expect((await getLearnerAccount(fin, x)).awards[0]).toMatchObject({ state: "ended", end_reason: "Left the programme" });
  });

  it("needs a reason, refuses duplicates and refuses awards to oneself or one's own learner", async () => {
    const x = await student();
    const sch = await createScholarship(fin, { name: `Rule ${randomUUID()}`, kind: "fixed", amount: "10" });
    const award = (personId: string, over = {}) => awardScholarship(fin, { scholarshipId: sch.id, personId, startDate: TODAY, reason: "Need", ...over });
    expect(await fieldsOf(award(x, { reason: "  " }))).toEqual({ reason: "v.required" });
    const a = await award(x);
    expect(await keyOf(award(x), "conflict")).toBe("fees.error.awardExists");
    await endAward(fin, a.id, { endDate: "2027-01-31", reason: "Ends later" });
    expect(await keyOf(award(x, { startDate: "2027-01-15" }), "conflict")).toBe("fees.error.awardExists");
    await award(x, { startDate: "2027-02-01" });

    const mine = await student("Own child");
    await addGuardianLink(owner, { studentPersonId: mine, guardianPersonId: fin.personId, relationship: "mother" });
    expect(await keyOf(award(mine), "forbidden")).toBe("fees.error.ownBenefit");
    const inv = await single(mine);
    expect(await keyOf(adjustInvoice(fin, inv.id, { kind: "credit", amount: "1", reason: "x", requestKey: key() }), "forbidden")).toBe("fees.error.ownBenefit");
    expect(await keyOf(voidInvoice(fin, inv.id, { reason: "x" }), "forbidden")).toBe("fees.error.ownBenefit");

    const self = await student("Self");
    const both = await member(owner, "Self Officer", "finance_officer", { personId: self });
    expect(await keyOf(awardScholarship(await both.ctx(), { scholarshipId: sch.id, personId: self, startDate: TODAY, reason: "Me" }), "forbidden")).toBe("fees.error.ownBenefit");
    expect((await listAwards(fin)).some((r) => r.person_id === self || r.person_id === mine)).toBe(false);
  });
});

describe("single invoices", () => {
  it("previews, issues once and applies only the chosen scholarships", async () => {
    const x = await student();
    const sch = await createScholarship(fin, { name: `Trip ${randomUUID()}`, kind: "percent", percent: "25" });
    const a = await awardScholarship(fin, { scholarshipId: sch.id, personId: x, startDate: TODAY, reason: "Need" });
    expect((await previewSingle(fin, singleInput(x))).totalMinor).toBe(10000);
    const input = singleInput(x, {
      awardIds: [a.id],
      note: "Paid by the club later",
      installments: [
        { dueDate: "2027-02-01", percent: "50" },
        { dueDate: "2027-01-01", percent: "50" },
      ],
    });
    const p = await previewSingle(fin, input);
    expect(p.totalMinor).toBe(7500);
    expect(p.installments).toEqual([
      { dueDate: "2027-01-01", amountMinor: 3750 },
      { dueDate: "2027-02-01", amountMinor: 3750 },
    ]);
    const confirm = { previewHash: p.hash, requestKey: key() };
    const r = await issueSingle(fin, input, confirm);
    expect(await issueSingle(fin, input, confirm)).toEqual({ ...r, repeated: true });
    expect(await keyOf(issueSingle(fin, { ...input, description: "Other" }, confirm), "conflict")).toBe("fees.error.requestReused");
    const p2 = await previewSingle(fin, input);
    await endAward(fin, a.id, { endDate: "2026-12-20", reason: "Stopped" });
    expect(await keyOf(issueSingle(fin, input, { previewHash: p2.hash, requestKey: key() }), "conflict")).toBe("fees.error.previewStale");
    expect((await getLearnerAccount(fin, x)).invoices).toHaveLength(1);
  });
});

describe("adjustments and voiding", () => {
  it("numbers credits and charges, refuses a credit above the balance and repeats safely", async () => {
    const x = await student();
    const { id } = await single(x);
    const adj = (over: Record<string, unknown>) => adjustInvoice(fin, id, { kind: "credit", amount: "10", reason: "Correction", requestKey: key(), ...over });
    expect(await fieldsOf(adj({ reason: "" }))).toEqual({ reason: "v.required" });
    expect(await fieldsOf(adj({ amount: "100.01" }))).toEqual({ amount: "fees.error.creditAboveBalance" });
    const p = await pay(x, id, 6000);
    expect(await fieldsOf(adj({ amount: "40.01" }))).toEqual({ amount: "fees.error.creditAboveBalancePaid" });
    const k = key();
    const first = await adj({ amount: "40", requestKey: k });
    expect(first.number).toMatch(/^ADJ-\d{6}$/);
    expect(await adj({ amount: "40", requestKey: k })).toEqual({ ...first, repeated: true });
    expect(await keyOf(adj({ amount: "39", requestKey: k }), "conflict")).toBe("fees.error.requestReused");
    expect((await getInvoice(fin, id)).invoice).toMatchObject({ balance_minor: 0, state: "paid", total_minor: 10000 });
    await adj({ kind: "charge", amount: "5" });
    const d = await getInvoice(fin, id);
    expect(d.invoice).toMatchObject({ balance_minor: 500, credits_minor: 4000, charges_minor: 500 });
    expect(d.adjustments.map((a) => a.kind)).toEqual(["credit", "charge"]);
    await reverse(p);
    expect((await getInvoice(fin, id)).invoice.balance_minor).toBe(6500);
  });

  it("voids only when nothing is paid net of reversals, and frees the plan for billing again", async () => {
    const plan = await activePlan();
    const x = await student();
    const id = (await bill(plan, [x])).invoiceIds[0];
    const p = await pay(x, id, 1000);
    expect(await keyOf(voidInvoice(fin, id, { reason: "Wrong plan" }), "conflict")).toBe("fees.error.voidPaid");
    await reverse(p);
    expect(await fieldsOf(voidInvoice(fin, id, { reason: "" }))).toEqual({ reason: "v.required" });
    await voidInvoice(fin, id, { reason: "Wrong plan" });
    await voidInvoice(fin, id, { reason: "Wrong plan" }); // retry
    expect(await keyOf(voidInvoice(fin, id, { reason: "Another reason" }), "conflict")).toBe("fees.error.invoiceVoid");
    expect(await keyOf(adjustInvoice(fin, id, { kind: "charge", amount: "1", reason: "x", requestKey: key() }), "conflict")).toBe("fees.error.invoiceVoid");
    expect((await getInvoice(fin, id)).invoice).toMatchObject({ state: "void", balance_minor: 0 });
    const again = await bill(plan, [x]);
    expect(again.issued).toBe(1);
    const acc = await getLearnerAccount(fin, x);
    expect(acc.invoices.map((i) => i.state).sort()).toEqual(["unpaid", "void"]);
    expect(acc.statement[0].entries.at(-1)!.balanceMinor).toBe(35001);
  });
});

describe("learner account and overview", () => {
  it("keeps a running balance per currency that equals the invoice balances", async () => {
    const x = await student();
    const usd = await single(x);
    const khr = await single(x, { currency: "KHR", items: [{ label: "Uniform", amount: "80,000", scholarshipApplies: true }] });
    await pay(x, usd.id, 2500);
    const p = await pay(x, usd.id, 1500);
    await reverse(p);
    await pay(x, khr.id, 3000000, "KHR");
    await adjustInvoice(fin, usd.id, { kind: "credit", amount: "5.50", reason: "Late change", requestKey: key() });
    const acc = await getLearnerAccount(fin, x);
    expect(acc.statement.map((s) => [s.currency, s.balanceMinor])).toEqual([
      ["KHR", 5000000],
      ["USD", 6950],
    ]);
    for (const s of acc.statement) {
      const owed = acc.invoices.filter((i) => i.currency === s.currency).reduce((a, i) => a + i.balance_minor, 0);
      expect(s.entries.at(-1)!.balanceMinor).toBe(owed);
      let run = 0;
      for (const e of s.entries) expect((run += e.amountMinor)).toBe(e.balanceMinor);
    }
    expect(acc.statement[1].entries.map((e) => e.kind).sort()).toEqual(["credit", "invoice", "payment", "payment", "reversal"]);
  });

  it("reports each currency on its own, with ageing that adds up to the outstanding amount", async () => {
    const [owed] = [await student("Oldest", north)];
    await single(owed, { currency: "THB", items: [{ label: "Hostel", amount: "1000", scholarshipApplies: false }], installments: [{ dueDate: "2026-09-01", percent: "50" }, { dueDate: "2027-03-01", percent: "50" }] });
    const late = await single(owed, { currency: "THB", items: [{ label: "Bus", amount: "300", scholarshipApplies: false }], installments: [{ dueDate: "2026-11-15", percent: "100" }] });
    await pay(owed, late.id, 10000, "THB");
    const fresh = await single(owed, { currency: "THB", items: [{ label: "Club", amount: "40", scholarshipApplies: false }], installments: [{ dueDate: TODAY, percent: "100" }] });
    await adjustInvoice(fin, fresh.id, { kind: "charge", amount: "7", reason: "Late sign-up", requestKey: key() });
    const all = await financeOverview(fin);
    expect(all.map((o) => o.currency)).toEqual(["KHR", "THB", "USD"]);
    expect(all.find((o) => o.currency === "THB")).toMatchObject({
      invoicedMinor: 134700,
      receivedMinor: 10000,
      outstandingMinor: 124700,
      overdueMinor: 70700,
      openInvoices: 3,
      ageing: { notDue: 54000, d30: 700, d60: 20000, d90: 0, over90: 50000 },
      largest: [{ personId: owed, overdueMinor: 70700, oldestDue: "2026-09-01" }],
    });
    for (const o of all) {
      expect(Object.values(o.ageing).reduce((a, v) => a + v, 0)).toBe(o.outstandingMinor);
      expect(o.invoicedMinor - o.receivedMinor).toBe(o.outstandingMinor);
    }
    // The campus officer's figures cover their campus only.
    expect((await financeOverview(finNorth)).map((o) => o.currency)).toEqual(["THB"]);
  });

  it("exports outstanding balances with plain decimals, a currency column and neutralised text", async () => {
    const x = await student("=HYPERLINK");
    await single(x, { items: [{ label: "Trip", amount: "1,234.50", scholarshipApplies: true }] });
    const { csv, filename } = await outstandingCsv(fin);
    expect(filename).toBe(`outstanding-${SLUG}-${TODAY}.csv`);
    expect(csv.startsWith("\uFEFFstudent_number,")).toBe(true);
    const line = csv.split("\r\n").find((l) => l.includes("HYPERLINK"))!;
    expect(line).toContain(",'=HYPERLINK");
    expect(line).toMatch(/,2026-12-10,USD,1234\.50,0\.00,1234\.50,1234\.50$/);
    const [ev] = await systemQuery<{ details: { rows: number } }>("select details from audit_events where action='export.outstanding_balances' and institution_id=$1", [fin.institution.id]);
    expect(ev.details).toEqual({ rows: csv.trim().split("\r\n").length - 1 });
    expect((await outstandingCsv(finNorth)).csv).not.toContain("HYPERLINK");
  });

  it("filters and searches the invoice list", async () => {
    const x = await student("Listable");
    const { id, number } = await single(x);
    for (const q of ["listable", number.toLowerCase()]) expect((await listInvoices(fin, { q })).rows.map((r) => r.id)).toEqual([id]);
    expect((await listInvoices(fin, { q: "listable", filter: "overdue" })).total).toBe(1);
    expect((await listInvoices(fin, { q: "listable", filter: "paid" })).total).toBe(0);
    await voidInvoice(fin, id, { reason: "Test" });
    expect((await listInvoices(fin, { q: "listable", filter: "void" })).total).toBe(1);
    expect((await listInvoices(fin, { q: "listable" })).total).toBe(0);
  });
});

describe("access", () => {
  it("shows an invoice to the learner and to guardians with fee visibility, without staff details", async () => {
    const x = await student("Shown");
    const other = await student("Hidden");
    const { id } = await single(x, { note: "Internal note" });
    const { id: otherId } = await single(other);
    const p = await pay(x, id, 500);
    await reverse(p);
    const learner = await (await member(owner, "Learner Login", "student", { personId: x })).ctx();
    const seen = await getInvoice(learner, id);
    expect(seen).toMatchObject({ access: "self", staff: null, canManage: false, canRecordPayment: false });
    expect(JSON.stringify(seen)).not.toContain("Internal note");
    expect(JSON.stringify(seen)).not.toContain("typed wrong");
    await expectCode(getInvoice(learner, otherId), "not_found");
    await expectCode(getLearnerAccount(learner, x), "forbidden");
    await expectCode(adjustInvoice(learner, id, { kind: "credit", amount: "1", reason: "x", requestKey: key() }), "forbidden");

    const g = await member(owner, "Guardian Login", "guardian");
    const link = await addGuardianLink(owner, { studentPersonId: x, guardianPersonId: g.personId, relationship: "father", canViewFees: false });
    await expectCode(getInvoice(await g.ctx(), id), "not_found");
    await setGuardianVisibility(owner, link.id, "fees", true);
    expect(await getInvoice(await g.ctx(), id)).toMatchObject({ access: "guardian", staff: null, canRecordPayment: false });
    await expectCode(getInvoice(await g.ctx(), otherId), "not_found");
    await setGuardianVisibility(owner, link.id, "fees", false);
    await expectCode(getInvoice(await g.ctx(), id), "not_found");
    expect(await getInvoice(fin, id)).toMatchObject({ access: "staff", staff: { note: "Internal note" }, canManage: true, canRecordPayment: true });
  });

  it("refuses directors, teachers, HR and registrars", async () => {
    const x = await student();
    const { id } = await single(x);
    for (const role of ["director", "teacher", "hr_officer", "registrar"]) {
      const c = await (await member(owner, `Role ${role}`, role)).ctx();
      await expectCode(listPlans(c), "forbidden");
      await expectCode(financeOverview(c), "forbidden");
      await expectCode(getLearnerAccount(c, x), "forbidden");
      await expectCode(outstandingCsv(c), "forbidden");
      await expectCode(createPlan(c, planInput()), "forbidden");
      await expectCode(getInvoice(c, id), "not_found");
    }
  });

  it("a finance officer sees billing details but can't open the student record", async () => {
    const x = await student("Billing");
    await expect(getStudent(fin, x)).rejects.toMatchObject({ code: expect.stringMatching(/not_found|forbidden/) });
    const { student: s } = await getLearnerAccount(fin, x);
    expect(Object.keys(s).sort()).toEqual(["campus_id", "campus_name", "display_name", "local_name", "person_id", "status", "student_number"]);
    expect((await searchLearners(fin, "billing")).map((r) => r.person_id)).toEqual([x]);
  });

  it("limits a campus finance officer to learners of that campus", async () => {
    const [m, k] = [await student("Main"), await student("Northern", north)];
    const plan = await activePlan();
    const { id } = await single(m);
    await expectCode(getLearnerAccount(finNorth, m), "not_found");
    await expectCode(getInvoice(finNorth, id), "not_found");
    await expectCode(adjustInvoice(finNorth, id, { kind: "charge", amount: "1", reason: "x", requestKey: key() }), "not_found");
    await expectCode(voidInvoice(finNorth, id, { reason: "x" }), "not_found");
    await expectCode(previewBatch(finNorth, { planId: plan, personIds: [k, m] }), "not_found");
    expect((await bill(plan, [k], finNorth)).issued).toBe(1);
    expect((await searchLearners(finNorth, "main")).length).toBe(0);
    expect((await listInvoices(finNorth, { filter: "all" })).rows.some((r) => r.person_id === m)).toBe(false);
    // Plans, scholarships and settings belong to the whole institution.
    expect(await keyOf(createPlan(finNorth, planInput()), "forbidden")).toBe("fees.error.wholeInstitutionOnly");
    await expectCode(saveFinanceSettings(finNorth, { paymentInstructions: "x" }), "forbidden");
  });

  it("keeps institutions apart", async () => {
    const x = await student();
    const plan = await activePlan();
    const { id } = await single(x);
    await expectCode(getPlan(b, plan), "not_found");
    await expectCode(getInvoice(b, id), "not_found");
    await expectCode(getLearnerAccount(b, x), "not_found");
    await expectCode(voidInvoice(b, id, { reason: "x" }), "not_found");
    await expectCode(previewBatch(fin, { planId: plan, personIds: [sB] }), "not_found");
    await expectCode(previewSingle(fin, singleInput(sB)), "not_found");
    expect(await listPlans(b)).toEqual([]);
    expect(await financeOverview(b)).toEqual([]);
  });

  it("answers nothing while the module is off", async () => {
    await systemQuery(`update institutions set modules = modules || '{"fees": false}' where slug=$1`, [SLUG]);
    try {
      const off = await ctxFor(finUser, SLUG, TODAY);
      for (const f of [() => listPlans(off), () => financeOverview(off), () => getInvoice(off, randomUUID()), () => createPlan(off, planInput()), () => outstandingCsv(off)]) expect(await keyOf(f(), "forbidden")).toBe("error.moduleDisabled");
    } finally {
      await systemQuery(`update institutions set modules = modules || '{"fees": true}' where slug=$1`, [SLUG]);
    }
  });
});

describe("settings and audit", () => {
  it("saves payment instructions, shows them on invoices and logs field names only", async () => {
    await saveFinanceSettings(fin, { paymentInstructions: "Pay at the front office.", receiptNote: "" });
    expect(await getFinanceSettings(fin)).toEqual({ paymentInstructions: "Pay at the front office.", receiptNote: null });
    const { id } = await single(await student());
    expect((await getInvoice(fin, id)).paymentInstructions).toBe("Pay at the front office.");
    const [ev] = await systemQuery<{ details: unknown }>("select details from audit_events where action='finance.settings_updated'");
    expect(ev.details).toEqual({ fields: ["paymentInstructions"] });
  });

  it("keeps names, reasons and amounts out of the audit log", async () => {
    const rows = await systemQuery<{ action: string; details: Record<string, unknown> }>("select action, details from audit_events where action ~ '^(invoice|scholarship|fee_plan|finance)'");
    expect(rows.length).toBeGreaterThan(20);
    const allowed = ["number", "personId", "invoice", "adjustment", "kind", "feePlanId", "issued", "skipped", "firstNumber", "lastNumber", "awardId", "scholarshipId", "endDate", "currency", "copiedFrom", "version", "from", "to", "fields"];
    for (const r of rows) for (const k of Object.keys(r.details)) expect(allowed, `${r.action}.${k}`).toContain(k);
  });
});

describe("demo seed", () => {
  it("adds consistent example data once", async () => {
    const ownerC = await makeUser("Owner C");
    await makeInstitution(ownerC, "gamma-fees");
    await systemQuery(`update institutions set modules = modules || '{"fees": true}' where slug='gamma-fees'`);
    const c = await ctxFor(ownerC, "gamma-fees", TODAY);
    const campusId = (await listCampuses(c))[0].id;
    const learnerPersonIds: string[] = [];
    for (let i = 1; i <= 6; i++) learnerPersonIds.push((await createStudent(c, { studentNumber: `D-${i}`, displayName: `Demo ${i}`, campusId })).personId);
    for (let i = 0; i < 2; i++) await ctxTx(c, (tx) => seedFees(tx, { ctx: c, learnerPersonIds }));
    expect((await listPlans(c)).map((p) => [p.status, p.billed])).toEqual([
      ["active", 5],
      ["draft", 0],
    ]);
    const [usd] = await financeOverview(c);
    // 5 × 450.00 − 25% of 400.00 − 50.00 − 20.00 credit + 10.00 charge.
    expect(usd).toMatchObject({ outstandingMinor: 225000 - 10000 - 5000 - 2000 + 1000, openInvoices: 5 });
    expect(usd.overdueMinor).toBeGreaterThan(0);
    for (const id of learnerPersonIds) {
      const acc = await getLearnerAccount(c, id);
      expect(acc.statement[0].entries.at(-1)!.balanceMinor).toBe(acc.statement[0].balanceMinor);
    }
  });
});
