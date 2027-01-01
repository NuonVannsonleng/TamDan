// Phase 3 milestone 2: staff attendance, contracts and payroll export.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import type { WorkspaceCtx } from "@/server/access/context";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { recentMonths } from "@/app/w/[slug]/staff-attendance/filters";
import { createEmployee, offboardEmployee, updateHrRecord } from "@/server/services/employees";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { getStaffSheet, saveStaffSheet, staffMonthCsv, staffMonthSummary, staffPersonMonth } from "@/server/services/staff-attendance";
import {
  CONTRACT_FILTERS,
  amendContract,
  cancelContract,
  createContract,
  employeesWithoutContract,
  endContract,
  getContract,
  listContracts,
  myContracts,
  signContract,
  updateContract,
} from "@/server/services/contracts";
import {
  addLineItem,
  approveRun,
  archiveComponent,
  assignComponent,
  cancelRun,
  computeLine,
  createComponent,
  createRun,
  endAssignment,
  generateLine,
  getRun,
  listComponents,
  listRuns,
  parseUnits,
  payrollCsv,
  removeLine,
  removeLineItem,
  returnRun,
  submitRun,
  updateLine,
  type PayItem,
} from "@/server/services/payroll";

const T = "2026-12-15"; // a Tuesday
const fieldsOf = (e: unknown) => (e as { fields?: Record<string, string> }).fields ?? {};
const keyOf = (e: unknown) => (e as { messageKey?: string }).messageKey;

const user: Record<string, UserRow> = {};
const pid: Record<string, string> = {};
let campusId: string;
let campusB: string;
let otherPerson: string;

const as = (k: string, slug = "wforce", today = T): Promise<WorkspaceCtx> => ctxFor(user[k], slug, today);
const modules = (m: Record<string, boolean>, slug = "wforce") => systemQuery("update institutions set modules = modules || $1::jsonb where slug=$2", [JSON.stringify(m), slug]);

async function hire(o: WorkspaceCtx, key: string, name: string, over: Record<string, unknown> = {}) {
  pid[key] = (await createEmployee(o, { employeeNumber: `E-${key}`, displayName: name, jobTitle: "Teacher", campusIds: [campusId], startDate: "2026-01-05", ...over })).personId;
}
async function account(o: WorkspaceCtx, key: string, role: string, campus?: string) {
  const email = `${key}.wf@example.test`;
  user[key] = await makeUser(`User ${key}`, email);
  await acceptInvitation(user[key], tokenOf((await createInvitation(o, { email, role, personId: pid[key], campusId: campus ?? null })).link));
}

const terms = (reference: string, over: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(),
  reference,
  jobTitle: "Teacher",
  employmentType: "full_time",
  startDate: "2026-01-05",
  endDate: "",
  hoursPerWeek: "40",
  payBasis: "monthly",
  payAmount: "500.00",
  currency: "USD",
  terms: "",
  ...over,
});
async function signed(ctx: WorkspaceCtx, person: string, reference: string, over: Record<string, unknown> = {}) {
  const { id } = await createContract(ctx, { ...terms(reference, over), personId: pid[person] });
  await signContract(ctx, id, { version: 1, signedOn: "2026-01-02" });
  return id;
}

beforeAll(async () => {
  await freshDb();
  user.owner = await makeUser("Workforce Owner");
  await makeInstitution(user.owner, "wforce");
  await modules({ leave: true, staffAttendance: true, contracts: true, payroll: true });
  const o = await as("owner");
  campusId = (await listCampuses(o))[0].id;
  campusB = ((await addCampus(o, "Second campus")) as { id: string }).id;
  await hire(o, "hr", "Hana Officer");
  await hire(o, "dir", "Dina Director");
  await hire(o, "ana", "Ana Teacher", { supervisorPersonId: "" });
  await hire(o, "ben", "Ben Teacher");
  await hire(o, "cam", "Cam Daily");
  await hire(o, "dot", "Dot Hourly");
  await hire(o, "eve", "Eve Riel");
  await hire(o, "fay", "Fay Volunteer");
  await hire(o, "gus", "Gus Nocontract");
  await hire(o, "far", "Far Campus", { campusIds: [campusB] });
  await account(o, "hr", "hr_officer");
  await account(o, "dir", "director");
  await account(o, "ana", "teacher");
  await account(o, "ben", "teacher");
  // Ana's supervisor is Ben; being a supervisor opens nothing.
  await systemQuery("update employee_profiles set supervisor_person_id=$2 where person_id=$1", [pid.ana, pid.ben]);

  user.owner2 = await makeUser("Other Owner");
  await makeInstitution(user.owner2, "wforce2");
  await modules({ leave: true, staffAttendance: true, contracts: true, payroll: true }, "wforce2");
  otherPerson = (await createEmployee(await as("owner2", "wforce2"), { employeeNumber: "X-1", displayName: "Other Employee", jobTitle: "Clerk", startDate: "2026-01-05" })).personId;
});

async function approvedLeave(person: string, dates: string[], opts: { paid?: boolean; portion?: number; status?: string; type?: string } = {}) {
  const [i] = await systemQuery<{ id: string }>("select id from institutions where slug='wforce'");
  const name = opts.type ?? (opts.paid === false ? "Unpaid secret type" : "Medical secret type");
  let [ty] = await systemQuery<{ id: string }>("select id from leave_types where institution_id=$1 and name=$2", [i.id, name]);
  ty ??= (await systemQuery<{ id: string }>("insert into leave_types (institution_id, name, is_paid) values ($1,$2,$3) returning id", [i.id, name, opts.paid !== false]))[0];
  const portion = opts.portion ?? 1;
  const [r] = await systemQuery<{ id: string }>(
    `insert into leave_requests (institution_id, person_id, leave_type_id, start_date, end_date, day_part, leave_year, days, reason, status, submitted_by)
     values ($1,$2,$3,$4,$5,$6,2026,$7,'Private secret reason',$8,$9) returning id`,
    [i.id, person, ty.id, dates[0], dates.at(-1), portion === 1 ? "full" : "am", dates.length * portion, opts.status ?? "approved", user.owner.id],
  );
  for (const d of dates) await systemQuery("insert into leave_request_days (institution_id, request_id, person_id, date, portion) values ($1,$2,$3,$4,$5)", [i.id, r.id, person, d, portion]);
}

describe("staff attendance", () => {
  const row = (k: string, status: string, over: Record<string, unknown> = {}) => ({ personId: pid[k], status, version: null, ...over });

  it("shows unmarked people as unmarked and prefills approved leave without its type", async () => {
    await approvedLeave(pid.ben, [T]);
    await approvedLeave(pid.cam, [T], { portion: 0.5 });
    await approvedLeave(pid.dot, [T], { status: "pending", type: "Pending secret type" });
    const sheet = await getStaffSheet(await as("hr"), { date: T });
    const by = Object.fromEntries(sheet.rows.map((r) => [r.personId, r]));
    expect(by[pid.ana]).toMatchObject({ entry: null, leave: null });
    expect(by[pid.ben]).toMatchObject({ entry: null, leave: "full" });
    expect(by[pid.cam].leave).toBe("half");
    expect(by[pid.dot].leave).toBeNull();
    expect(JSON.stringify(sheet)).not.toMatch(/secret/i);
    // Nothing is stored until someone saves.
    expect(await systemQuery("select 1 from staff_attendance")).toHaveLength(0);
  });

  it("does not prefill leave when the leave module is off", async () => {
    await modules({ leave: false });
    const sheet = await getStaffSheet(await as("hr"), { date: T });
    expect(sheet.rows.every((r) => r.leave === null)).toBe(true);
    await modules({ leave: true });
  });

  it("lists only people employed on the date, in the chosen campus, and refuses future dates", async () => {
    const hr = await as("hr");
    expect((await getStaffSheet(hr, { date: "2026-01-04" })).rows).toHaveLength(0);
    expect((await getStaffSheet(hr, { date: T, campusId: campusB })).rows.map((r) => r.personId)).toEqual([pid.far]);
    expect(fieldsOf(await expectCode(getStaffSheet(hr, { date: "2026-12-16" }), "validation")).date).toBe("workforce.attendance.error.future");
    expect(fieldsOf(await expectCode(saveStaffSheet(hr, { date: "2026-12-16", rows: [row("ana", "present")] }), "validation")).date).toBeTruthy();
    await expectCode(getStaffSheet(hr, { date: "2026-02-30" }), "validation");
  });

  it("saves rows, and saving the same rows again changes nothing", async () => {
    const hr = await as("hr");
    const input = { date: T, rows: [row("ana", "present", { checkIn: "07:30" }), row("ben", "on_leave"), row("cam", "late", { checkIn: "08:10", note: "Bus" })] };
    const r = await saveStaffSheet(hr, input);
    expect(r.saved).toHaveLength(3);
    const again = await saveStaffSheet(hr, input);
    expect(again.saved).toHaveLength(3);
    expect(again.saved.every((s) => s.entry.version === 1)).toBe(true);
    expect(await systemQuery("select 1 from staff_attendance_changes")).toHaveLength(0);
  });

  it("reports a conflict for one person without losing the others", async () => {
    const owner = await as("owner");
    const hr = await as("hr");
    // The owner corrects Ana; HR still has version 1 on screen and also marks two other people.
    await saveStaffSheet(owner, { date: T, rows: [row("ana", "late", { version: 1, checkIn: "07:50", reason: "Gate log" })] });
    const r = await saveStaffSheet(hr, {
      date: T,
      rows: [row("ana", "absent", { version: 1, reason: "Not seen" }), row("dot", "present"), row("cam", "present", { version: 1, checkIn: "07:55", note: "Bus", reason: "Clock was wrong" })],
    });
    expect(r.conflicts).toEqual([{ personId: pid.ana, current: { status: "late", checkIn: "07:50", checkOut: null, note: null, version: 2 } }]);
    expect(r.saved.map((s) => s.personId).sort()).toEqual([pid.dot, pid.cam].sort());
    const now = await getStaffSheet(hr, { date: T });
    expect(now.rows.find((x) => x.personId === pid.ana)!.entry!.status).toBe("late");
    // Two people marking the same unmarked person: the second one gets a conflict, not an overwrite.
    const second = await saveStaffSheet(owner, { date: T, rows: [row("dot", "absent")] });
    expect(second.conflicts[0].current.status).toBe("present");
  });

  it("needs a reason for a correction, keeps the history and records no names or reasons in the audit log", async () => {
    const hr = await as("hr");
    const noReason = await saveStaffSheet(hr, { date: T, rows: [row("ana", "present", { version: 2 }), row("eve", "present")] });
    expect(noReason.problems).toEqual([{ personId: pid.ana, field: "reason", key: "workforce.attendance.error.reason" }]);
    expect(noReason.saved.map((s) => s.personId)).toEqual([pid.eve]);
    const bad = await saveStaffSheet(hr, { date: T, rows: [row("fay", "present", { checkIn: "09:00", checkOut: "08:00" })] });
    expect(bad.problems[0]).toMatchObject({ field: "checkOut", key: "v.timeOrder" });
    const month = await staffPersonMonth(hr, pid.ana, "2026-12");
    expect(month.days[0].changes).toHaveLength(1);
    expect(month.days[0].changes[0]).toMatchObject({ from: { status: "present", checkIn: "07:30" }, to: { status: "late", checkIn: "07:50" }, reason: "Gate log", by: "Workforce Owner" });
    const log = await systemQuery<{ details: unknown }>("select details from audit_events where action like 'staff_attendance%'");
    expect(log.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toMatch(/Gate log|Ana|Bus/);
  });

  it("shows employees only their own record, without the names of colleagues", async () => {
    const ana = await as("ana");
    const mine = await staffPersonMonth(ana, pid.ana, "2026-12");
    expect(mine.viewer).toBe("self");
    expect(mine.days[0]).toMatchObject({ date: T, status: "late" });
    expect(mine.days[0].changes[0].by).toBeNull();
    await expectCode(staffPersonMonth(ana, pid.cam), "not_found");
    await expectCode(getStaffSheet(ana), "forbidden");
    await expectCode(saveStaffSheet(ana, { date: T, rows: [row("ana", "present", { version: 2, reason: "x" })] }), "forbidden");
    // Supervisors and directors get no access from their role.
    await expectCode(staffPersonMonth(await as("ben"), pid.ana), "not_found");
    await expectCode(staffPersonMonth(await as("dir"), pid.ana), "not_found");
    await expectCode(staffMonthSummary(await as("dir")), "forbidden");
  });

  it("summarises a month and exports it, counting unmarked days apart from absences", async () => {
    const hr = await as("hr");
    const s = await staffMonthSummary(hr, { month: "2026-12" });
    const gus = s.rows.find((r) => r.personId === pid.gus)!;
    expect(gus.absent).toBe(0);
    expect(gus.unmarked).toBeGreaterThan(0);
    const ana = s.rows.find((r) => r.personId === pid.ana)!;
    expect(ana).toMatchObject({ late: 1, present: 0, unmarked: gus.unmarked - 1 });
    const { csv, filename } = await staffMonthCsv(hr, { month: "2026-12" });
    expect(filename).toBe("staff-attendance-2026-12.csv");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("E-ana,Ana Teacher,Teacher,0,1,0,0,0,");
    await expectCode(staffMonthSummary(hr, { month: "2027-01" }), "validation");
    await expectCode(staffMonthCsv(await as("dir"), { month: "2026-12" }), "forbidden");
  });

  it("keeps a campus manager to their campus", async () => {
    const o = await as("owner");
    await hire(o, "hrb", "Hugo Campus", { campusIds: [campusB] });
    await account(o, "hrb", "hr_officer", campusB);
    const hrb = await as("hrb");
    const ids = (await getStaffSheet(hrb, { date: T })).rows.map((r) => r.personId).sort();
    expect(ids).toEqual([pid.far, pid.hrb].sort());
    await expectCode(getStaffSheet(hrb, { date: T, campusId }), "not_found");
    await expectCode(saveStaffSheet(hrb, { date: T, rows: [row("gus", "present")] }), "not_found");
    await expectCode(staffPersonMonth(hrb, pid.ana), "not_found");
    const mixed = await saveStaffSheet(hrb, { date: T, rows: [row("gus", "present"), row("far", "present")] });
    expect(mixed.saved.map((s) => s.personId)).toEqual([pid.far]);
    expect(mixed.problems.map((p) => p.personId)).toEqual([pid.gus]);
    // Pay of the whole institution isn't open to one campus.
    expect(keyOf(await expectCode(listRuns(hrb), "forbidden"))).toBe("workforce.payroll.error.scope");
    await expectCode(createContract(hrb, { ...terms("C-X"), personId: pid.ana }), "not_found");
  });
});

describe("contracts", () => {
  let ana: string;
  let amended: string;

  it("drafts, edits, signs and then never changes the terms", async () => {
    const hr = await as("hr");
    const input = { ...terms("C-001", { payAmount: "1,250.50" }), personId: pid.ana };
    ana = (await createContract(hr, input)).id;
    expect((await createContract(hr, input)).id).toBe(ana); // double tap
    expect(await systemQuery("select 1 from employment_contracts")).toHaveLength(1);
    await updateContract(hr, ana, { ...terms("C-001", { payAmount: "1300.55" }), version: 1 });
    expect(keyOf(await expectCode(updateContract(hr, ana, { ...terms("C-001"), version: 1 }), "conflict"))).toBe("workforce.error.stale");
    expect(fieldsOf(await expectCode(signContract(hr, ana, { version: 2, signedOn: "2026-12-16" }), "validation")).signedOn).toBe("workforce.contracts.error.signedFuture");
    await signContract(hr, ana, { version: 2, signedOn: "2026-01-02" });
    await signContract(hr, ana, { version: 2, signedOn: "2026-01-02" }); // retry
    const c = await getContract(hr, ana);
    expect(c).toMatchObject({ status: "signed", phase: "current", pay_amount_minor: 130055, currency: "USD", signed_on: "2026-01-02", viewer: "manager" });
    expect(keyOf(await expectCode(updateContract(hr, ana, { ...terms("C-001", { payAmount: "9999" }), version: 3 }), "conflict"))).toBe("workforce.contracts.error.notDraft");
    await expectCode(cancelContract(hr, ana, { version: 3 }), "conflict");
    expect((await getContract(hr, ana)).pay_amount_minor).toBe(130055);
  });

  it("checks the fields", async () => {
    const hr = await as("hr");
    const bad = async (over: Record<string, unknown>) => fieldsOf(await expectCode(createContract(hr, { ...terms("C-BAD", over), personId: pid.gus }), "validation"));
    expect(await bad({ payAmount: "12.345" })).toHaveProperty("payAmount");
    expect(await bad({ payAmount: "" })).toHaveProperty("payAmount");
    expect(await bad({ endDate: "2025-12-31" })).toHaveProperty("endDate", "v.dateOrder");
    expect(await bad({ currency: "US" })).toHaveProperty("currency");
    expect(await bad({ hoursPerWeek: "200" })).toHaveProperty("hoursPerWeek");
    expect(await bad({ reference: "c-001" })).toHaveProperty("reference", "workforce.contracts.error.reference");
  });

  it("keeps terms and pay away from directors, supervisors and colleagues", async () => {
    for (const k of ["dir", "ben"]) {
      const c = await as(k);
      await expectCode(getContract(c, ana), "not_found");
      await expectCode(listContracts(c), "forbidden");
      await expectCode(createContract(c, { ...terms("C-900"), personId: pid.gus }), "forbidden");
      await expectCode(signContract(c, ana, { version: 3, signedOn: T }), "forbidden");
      expect(await myContracts(c)).toEqual([]);
    }
  });

  it("shows employees their own signed contracts only", async () => {
    const me = await as("ana");
    expect((await myContracts(me)).map((c) => c.id)).toEqual([ana]);
    expect(await getContract(me, ana)).toMatchObject({ viewer: "self", pay_amount_minor: 130055 });
    const hr = await as("hr");
    const draft = await createContract(hr, { ...terms("C-DRAFT", { startDate: "2028-01-01" }), personId: pid.ana });
    await expectCode(getContract(me, draft.id), "not_found");
    await cancelContract(hr, draft.id, { version: 1 });
  });

  it("refuses overlapping signed contracts", async () => {
    const hr = await as("hr");
    const { id } = await createContract(hr, { ...terms("C-002", { startDate: "2026-06-01" }), personId: pid.ana });
    expect(keyOf(await expectCode(signContract(hr, id, { version: 1, signedOn: T }), "conflict"))).toBe("workforce.contracts.error.overlap");
    expect((await getContract(hr, id)).status).toBe("draft");
    await cancelContract(hr, id, { version: 1 });
    // A cancelled draft gives its reference back.
    const again = await createContract(hr, { ...terms("C-002", { startDate: "2028-06-01" }), personId: pid.ana });
    await cancelContract(hr, again.id, { version: 1 });
  });

  it("amends through a chain that ends the old contract the day before", async () => {
    const hr = await as("hr");
    expect(fieldsOf(await expectCode(amendContract(hr, ana, terms("C-001-A", { startDate: "2026-01-05" })), "validation")).startDate).toBe("workforce.contracts.error.amendStart");
    amended = (await amendContract(hr, ana, terms("C-001-A", { startDate: "2026-12-10", payAmount: "1400" }))).id;
    // Still in force until the amendment is signed, and only one amendment at a time.
    expect(await getContract(hr, ana)).toMatchObject({ end_date: null, next_reference: "C-001-A", next_status: "draft" });
    expect((await getContract(await as("ana"), ana)).next_reference).toBeNull();
    expect(keyOf(await expectCode(amendContract(hr, ana, terms("C-001-B", { startDate: "2026-12-12" })), "conflict"))).toBe("workforce.contracts.error.alreadyAmended");
    await signContract(hr, amended, { version: 1, signedOn: "2026-12-08" });
    expect(await getContract(hr, ana)).toMatchObject({ end_date: "2026-12-09", phase: "ended", pay_amount_minor: 130055, next_status: "signed" });
    expect(await getContract(hr, amended)).toMatchObject({ supersedes_id: ana, supersedes_reference: "C-001", phase: "current" });
    await expectCode(amendContract(hr, ana, terms("C-001-C", { startDate: "2026-12-12" })), "conflict");
  });

  it("ends a contract early with a reason but never later", async () => {
    const hr = await as("hr");
    const id = await signed(hr, "ben", "C-010", { endDate: "2027-06-30" });
    expect(fieldsOf(await expectCode(endContract(hr, id, { version: 2, endDate: "2026-12-31", reason: " " }), "validation"))).toHaveProperty("reason");
    expect(fieldsOf(await expectCode(endContract(hr, id, { version: 2, endDate: "2027-07-31", reason: "x" }), "validation")).endDate).toBe("workforce.contracts.error.endLater");
    await endContract(hr, id, { version: 2, endDate: "2027-01-31", reason: "Agreed" });
    expect(await getContract(hr, id)).toMatchObject({ end_date: "2027-01-31", end_reason: "Agreed", pay_amount_minor: 50000 });
    expect((await listContracts(hr, { filter: "ending" })).rows.map((r) => r.id)).toEqual([id]);
    const log = await systemQuery("select details from audit_events where action like 'contract.%'");
    expect(JSON.stringify(log)).not.toMatch(/Agreed|50000|130055|Ben|Ana/);
  });

  it("lists people without a contract and mentions older HR notes", async () => {
    const hr = await as("hr");
    const ids = (await employeesWithoutContract(hr)).map((e) => e.person_id);
    expect(ids).toContain(pid.gus);
    expect(ids).not.toContain(pid.ana);
    expect((await getContract(hr, amended)).older_note).toBe(false);
    await updateHrRecord(hr, pid.ana, { contractReference: "Paper 7", contractEnd: "", privateNotes: "" });
    expect((await getContract(hr, amended)).older_note).toBe(true);
  });

  it("stops people from preparing their own contract", async () => {
    const hr = await as("hr");
    expect(keyOf(await expectCode(createContract(hr, { ...terms("C-OWN"), personId: pid.hr }), "forbidden"))).toBe("workforce.contracts.error.own");
    const o = await as("owner");
    const { id } = await createContract(o, { ...terms("C-OWN"), personId: pid.hr });
    await expectCode(signContract(hr, id, { version: 1, signedOn: T }), "forbidden");
    await signContract(o, id, { version: 1, signedOn: "2026-01-02" });
  });

  it("opens every filter of the contract list", async () => {
    const hr = await as("hr");
    for (const filter of CONTRACT_FILTERS) expect((await listContracts(hr, { filter })).rows, filter).toBeInstanceOf(Array);
  });

  it("is isolated between institutions and off when the module is off", async () => {
    const o2 = await as("owner2", "wforce2");
    await expectCode(getContract(o2, ana), "not_found");
    await expectCode(createContract(o2, { ...terms("C-001"), personId: pid.ana }), "not_found");
    await expectCode(signContract(o2, ana, { version: 1, signedOn: T }), "not_found");
    await expectCode(staffPersonMonth(o2, pid.ana), "not_found");
    await expectCode(saveStaffSheet(o2, { date: T, rows: [{ personId: pid.ana, status: "present", version: null }] }), "not_found");
    await expectCode(saveStaffSheet(await as("hr"), { date: T, rows: [{ personId: otherPerson, status: "present", version: null }] }), "not_found");
    await modules({ contracts: false, staffAttendance: false });
    const hr = await as("hr");
    await expectCode(listContracts(hr), "forbidden");
    await expectCode(myContracts(await as("ana")), "forbidden");
    await expectCode(getStaffSheet(hr), "forbidden");
    await expectCode(staffPersonMonth(await as("ana"), pid.ana), "forbidden");
    // Payroll depends on contracts.
    expect(keyOf(await expectCode(listRuns(hr), "forbidden"))).toBe("error.moduleDisabled");
    await modules({ contracts: true, staffAttendance: true });
  });
});

describe("payroll arithmetic", () => {
  const item = (over: Partial<PayItem>): PayItem => ({ id: "i", name: "Item", kind: "earning", amountMinor: 0, source: "component", ...over });

  it("parses units with at most two decimals", () => {
    expect(parseUnits("12.5")).toBe(1250);
    expect(parseUnits("0.05")).toBe(5);
    expect(parseUnits("១២.២៥")).toBe(1225);
    for (const bad of ["", "1.234", "-1", "1,5", "abc", "1e3"]) expect(parseUnits(bad)).toBeNull();
  });

  it("multiplies cents by hundredths exactly and rounds halves up", () => {
    // 10.05 × 7.35 = 73.8675 → 73.87; floating point would give 73.86749…
    expect(computeLine("hourly", 1005, 735, []).baseMinor).toBe(7387);
    // 0.35 × 0.30 = 0.105 → 0.11
    expect(computeLine("hourly", 35, 30, []).baseMinor).toBe(11);
    expect(computeLine("daily", 1999, 2150, []).baseMinor).toBe(42979); // 19.99 × 21.5 = 429.785 → 429.79
    expect(computeLine("daily", 1999, null, []).baseMinor).toBe(0);
    expect(computeLine("monthly", 50001, 123, []).baseMinor).toBe(50001);
  });

  it("rounds percentages of base pay only and leaves removed items out", () => {
    const a = computeLine("monthly", 33333, null, [
      item({ percentBp: 750 }), // 7.5% of 333.33 = 24.99975 → 25.00
      item({ amountMinor: 1001 }),
      item({ kind: "deduction", percentBp: 333 }), // 3.33% of 333.33 = 11.0998… → 11.10
      item({ kind: "deduction", source: "manual", amountMinor: 99999, removedReason: "mistake" }),
    ]);
    expect(a).toMatchObject({ baseMinor: 33333, grossMinor: 36834, deductionsMinor: 1110, netMinor: 35724 });
  });
});

describe("payroll runs", () => {
  let runId: string;
  let transport: string;
  let share: string;
  const period = { periodStart: "2026-12-01", periodEnd: "2026-12-31", payDate: "2026-12-31", currency: "USD" };
  const view = async (k = "hr") => getRun(await as(k), runId);
  const line = async (k: string) => (await view()).lines.find((l) => l.person_id === pid[k])!;
  const version = async () => (await view()).run.version;

  beforeAll(async () => {
    const hr = await as("hr");
    await signed(hr, "cam", "C-020", { payBasis: "daily", payAmount: "19.99" });
    await signed(hr, "dot", "C-030", { payBasis: "hourly", payAmount: "10.05" });
    await signed(hr, "eve", "C-040", { currency: "KHR", payAmount: "2000000" });
    await signed(hr, "fay", "C-050", { payBasis: "none", payAmount: "" });
    transport = (await createComponent(hr, { requestKey: randomUUID(), name: "=Transport", kind: "earning", method: "fixed", amount: "15.25", currency: "USD" })).id;
    share = (await createComponent(hr, { requestKey: randomUUID(), name: "Example share", kind: "deduction", method: "percent", percent: "3.33" })).id;
    for (const k of ["ana", "cam", "dot"]) await assignComponent(hr, { requestKey: randomUUID(), componentId: share, personId: pid[k], startDate: "2026-01-05" });
    await assignComponent(hr, { requestKey: randomUUID(), componentId: transport, personId: pid.ana, amount: "20.10", startDate: "2026-12-15" });
    await approvedLeave(pid.ana, ["2026-12-03", "2026-12-04"], { paid: false });
    await saveStaffSheet(hr, {
      date: "2026-12-14",
      rows: [
        { personId: pid.cam, status: "half_day", version: null },
        { personId: pid.ana, status: "absent", version: null },
      ],
    });
    // Cam: present on the 15th and half a day on the 14th → 1.5 days.
  });

  it("generates one line per matching contract and says who was left out and why", async () => {
    const hr = await as("hr");
    const input = { requestKey: randomUUID(), name: "December", ...period };
    runId = (await createRun(hr, input)).id;
    expect((await createRun(hr, input)).id).toBe(runId); // double tap
    expect(await listRuns(hr)).toHaveLength(1);
    const v = await view();
    expect(v.lines.map((l) => l.employee_number).sort()).toEqual(["E-ana", "E-ben", "E-cam", "E-dot", "E-hr"]);
    const out = Object.fromEntries(v.leftOut.map((l) => [l.employee_number, l.reason]));
    expect(out).toMatchObject({ "E-gus": "no_contract", "E-dir": "no_contract", "E-eve": "other_currency", "E-fay": "unpaid" });
    const cam = await line("cam");
    expect(cam).toMatchObject({ units: "1.50", base_minor: 2999, days_present: "1.5" }); // 19.99 × 1.5 = 29.985 → 29.99
    expect(await line("dot")).toMatchObject({ units: null, base_minor: 0 });
  });

  it("flags contract changes, unpaid leave and absences instead of prorating", async () => {
    const ana = await line("ana");
    // The latest contract in full, even though it started on the 10th.
    expect(ana).toMatchObject({ rate_minor: 140000, base_minor: 140000, unpaid_leave_days: "2.0", days_absent: "1.0" });
    expect(ana.flags).toEqual(expect.arrayContaining(["starts_inside", "changed_inside", "unpaid_leave", "absences", "component_partial"]));
    expect(ana.items.find((i) => i.name === "=Transport")!.amountMinor).toBe(2010); // the override
    expect(ana.items.find((i) => i.name === "Example share")!.amountMinor).toBe(4662); // 3.33% of 1400.00
    expect(ana.net_minor).toBe(140000 + 2010 - 4662);
    expect((await line("dot")).flags).toContain("units_missing");
    expect((await line("hr")).flags).toContain("own_line");
    expect((await line("ben")).flags).toEqual([]);
  });

  it("takes typed units and manual items with a reason, and refuses stale edits", async () => {
    const hr = await as("hr");
    const dot = await line("dot");
    expect(fieldsOf(await expectCode(updateLine(hr, runId, dot.id, { rev: dot.rev, units: "7.355" }), "validation"))).toHaveProperty("units");
    expect(fieldsOf(await expectCode(updateLine(hr, runId, dot.id, { rev: dot.rev, units: "745" }), "validation"))).toHaveProperty("units");
    await updateLine(hr, runId, dot.id, { rev: dot.rev, units: "7.35", note: "Typed from the time sheet" });
    expect(await line("dot")).toMatchObject({ units: "7.35", base_minor: 7387, deductions_minor: 246, net_minor: 7141 }); // 3.33% of 73.87 = 2.4598…
    expect(keyOf(await expectCode(updateLine(hr, runId, dot.id, { rev: dot.rev, units: "8" }), "conflict"))).toBe("workforce.error.stale");

    const now = await line("dot");
    const add = { rev: now.rev, requestKey: randomUUID(), kind: "deduction", name: "Advance", amount: "100.00", reason: "Paid in advance" };
    expect(fieldsOf(await expectCode(addLineItem(hr, runId, dot.id, { ...add, reason: "" }), "validation"))).toHaveProperty("reason");
    await addLineItem(hr, runId, dot.id, add);
    await addLineItem(hr, runId, dot.id, add); // retry
    const neg = await line("dot");
    expect(neg.items.filter((i) => i.source === "manual")).toHaveLength(1);
    expect(neg).toMatchObject({ net_minor: 7141 - 10000 });
    expect(neg.flags).toContain("negative_net");
    expect(keyOf(await expectCode(submitRun(hr, runId, { version: await version() }), "validation"))).toBe("workforce.payroll.error.negativeNet");
    await removeLineItem(hr, runId, dot.id, { rev: neg.rev, itemId: add.requestKey, reason: "Not agreed" });
    expect((await line("dot")).net_minor).toBe(7141);
    await expectCode(removeLineItem(hr, runId, dot.id, { rev: (await line("dot")).rev, itemId: (await line("dot")).items[0].id, reason: "x" }), "not_found");
  });

  it("regenerates one line and keeps typed units and manual items", async () => {
    const hr = await as("hr");
    const before = await line("dot");
    await endAssignment(hr, (await listComponents(hr)).assignments.find((a) => a.person_id === pid.dot)!.id, { endDate: "2026-11-30" });
    expect((await generateLine(hr, runId, pid.dot)).removed).toBe(false);
    const after = await line("dot");
    expect(after).toMatchObject({ units: "7.35", base_minor: 7387, deductions_minor: 0, note: before.note });
    expect(after.items).toHaveLength(1);
    // Someone can be taken out of a draft and added again.
    const ben = await line("ben");
    await removeLine(hr, runId, ben.id, { rev: ben.rev });
    expect((await view()).leftOut.find((l) => l.person_id === pid.ben)!.reason).toBe("not_included");
    await generateLine(hr, runId, pid.ben);
    expect(await line("ben")).toMatchObject({ base_minor: 50000 });
    await expectCode(generateLine(hr, runId, pid.gus), "not_found");
  });

  it("blocks submission while units are missing and refuses export before approval", async () => {
    const hr = await as("hr");
    const dot = await line("dot");
    await updateLine(hr, runId, dot.id, { rev: dot.rev, units: "", note: "" });
    expect(keyOf(await expectCode(submitRun(hr, runId, { version: await version() }), "validation"))).toBe("workforce.payroll.error.unitsMissing");
    await updateLine(hr, runId, dot.id, { rev: (await line("dot")).rev, units: "7.35", note: '=HYPERLINK("http://evil.test")' });
    expect(keyOf(await expectCode(payrollCsv(hr, runId), "forbidden"))).toBe("workforce.payroll.error.notApproved");
    await submitRun(hr, runId, { version: await version() });
    await expectCode(payrollCsv(hr, runId), "forbidden");
    await expectCode(updateLine(hr, runId, dot.id, { rev: (await line("dot")).rev, units: "9" }), "conflict");
  });

  it("refuses approval by anyone who prepared, changed or submitted the run", async () => {
    const hr = await as("hr");
    expect((await view()).approval).toBe("own_work");
    expect(keyOf(await expectCode(approveRun(hr, runId, { version: await version() }), "forbidden"))).toBe("workforce.payroll.error.selfApproval");
    // A second officer who changes a figure after a return can't approve it either.
    const o = await as("owner");
    await hire(o, "hr2", "Hema Officer");
    await account(o, "hr2", "hr_officer");
    const hr2 = await as("hr2");
    await expectCode(returnRun(o, runId, { version: await version(), note: "" }), "validation");
    await returnRun(o, runId, { version: await version(), note: "Check the days" });
    expect((await view()).run).toMatchObject({ status: "draft", review_note: "Check the days" });
    const cam = await line("cam");
    await updateLine(hr2, runId, cam.id, { rev: cam.rev, units: "2", note: "" });
    await submitRun(hr, runId, { version: await version() });
    await expectCode(approveRun(hr2, runId, { version: await version() }), "forbidden");
    expect(keyOf(await expectCode(approveRun(o, runId, { version: (await version()) - 1 }), "conflict"))).toBe("workforce.error.stale");
    expect((await view("owner")).approval).toBe("allowed");
    await approveRun(o, runId, { version: await version() });
  });

  it("never changes an approved run", async () => {
    const hr = await as("hr");
    const v = await version();
    const l = await line("dot");
    const before = JSON.stringify((await view()).lines);
    for (const p of [
      updateLine(hr, runId, l.id, { rev: l.rev, units: "1" }),
      addLineItem(hr, runId, l.id, { rev: l.rev, requestKey: randomUUID(), kind: "earning", name: "X", amount: "1", reason: "x" }),
      generateLine(hr, runId, pid.dot),
      removeLine(hr, runId, l.id, { rev: l.rev }),
      submitRun(hr, runId, { version: v }),
      returnRun(hr, runId, { version: v, note: "x" }),
      cancelRun(hr, runId, { version: v }),
    ])
      expect(keyOf(await expectCode(p, "conflict"))).toBe("workforce.payroll.error.approvedFixed");
    // Later changes to components don't reach it.
    await archiveComponent(hr, share);
    expect(JSON.stringify((await view()).lines)).toBe(before);
  });

  it("exports plain decimals with one column per component and neutralises formulas", async () => {
    const hr = await as("hr");
    expect((await view()).run.last_exported_at).toBeNull();
    await systemQuery("update payroll_lines set display_name='=cmd|calc' where person_id=$1", [pid.ben]);
    const { csv, filename } = await payrollCsv(hr, runId);
    expect(filename).toBe("payroll-2026-12-01-to-2026-12-31-USD.csv");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("need review by someone qualified in local rules");
    const table = csv.split("\r\n\r\n")[1].split("\r\n");
    expect(table[0]).toBe(
      "employee_number,display_name,contract_reference,currency,pay_basis,rate,units,base,earning: =Transport,gross,deduction: Example share,deductions_total,net,days_present,days_absent,paid_leave_days,unpaid_leave_days,note",
    );
    expect(table).toContain("E-ana,Ana Teacher,C-001-A,USD,monthly,1400.00,,1400.00,20.10,1420.10,46.62,46.62,1373.48,1.0,1.0,0.0,2.0,");
    expect(table.find((r) => r.startsWith("E-dot"))).toBe(`E-dot,Dot Hourly,C-030,USD,hourly,10.05,7.35,73.87,0.00,73.87,0.00,0.00,73.87,1.0,0.0,0.0,0.0,"'=HYPERLINK(""http://evil.test"")"`);
    expect(table.find((r) => r.startsWith("E-ben"))).toContain(",'=cmd|calc,");
    expect((await view()).run.last_exported_at).not.toBeNull();
    const log = await systemQuery<{ action: string; details: unknown }>("select action, details from audit_events where action like '%payroll%'");
    expect(log.filter((a) => a.action === "export.payroll")).toHaveLength(1);
    expect(JSON.stringify(log)).not.toMatch(/Advance|Not agreed|Ana|1400|time sheet/);
  });

  it("corrects in a later run, warns about the overlap and can cancel before approval", async () => {
    const hr = await as("hr");
    const second = (await createRun(hr, { requestKey: randomUUID(), name: "Correction", ...period })).id;
    const v = await getRun(hr, second);
    expect(v.overlapping.map((r) => r.id)).toEqual([runId]);
    await cancelRun(hr, second, { version: v.run.version });
    expect((await getRun(hr, second)).run.status).toBe("cancelled");
    await expectCode(generateLine(hr, second, pid.ben), "conflict");
  });

  it("marks a line outdated when its contract changed after generation", async () => {
    const hr = await as("hr");
    const o = await as("owner");
    const next = (await createRun(hr, { requestKey: randomUUID(), name: "February", ...period, periodStart: "2027-02-01", periodEnd: "2027-02-28", payDate: "" })).id;
    // Ben's contract ends on 31 January, so he isn't in this run at all.
    const v = await getRun(hr, next);
    expect(v.leftOut.find((l) => l.person_id === pid.ben)!.reason).toBe("no_contract");
    const dot = v.lines.find((l) => l.person_id === pid.dot)!;
    const contract = await getContract(hr, dot.contract_id);
    await endContract(hr, dot.contract_id, { version: contract.version, endDate: "2027-01-31", reason: "Synthetic" });
    expect((await getRun(hr, next)).lines.find((l) => l.person_id === pid.dot)!.flags).toContain("outdated");
    expect((await generateLine(hr, next, pid.dot)).removed).toBe(true);
    // Offboarded people with an open contract are flagged.
    await offboardEmployee(o, pid.cam, { effectiveDate: "2026-12-20", reason: "" });
    expect((await getRun(hr, next)).lines.find((l) => l.person_id === pid.cam)!.flags).toContain("employment_ended");
  });

  it("stops people from giving themselves a component, and refuses double assignment", async () => {
    const hr = await as("hr");
    expect(keyOf(await expectCode(assignComponent(hr, { requestKey: randomUUID(), componentId: transport, personId: pid.hr, startDate: T }), "forbidden"))).toBe("workforce.payroll.error.ownComponent");
    await expectCode(assignComponent(hr, { requestKey: randomUUID(), componentId: transport, personId: pid.ana, startDate: "2026-12-20" }), "conflict");
    await expectCode(createComponent(hr, { requestKey: randomUUID(), name: "=transport", kind: "earning", method: "fixed", amount: "1", currency: "USD" }), "validation");
  });

  it("is closed to directors and other institutions, and off without contracts", async () => {
    for (const k of ["dir", "ana"]) {
      const c = await as(k);
      await expectCode(getRun(c, runId), "forbidden");
      await expectCode(payrollCsv(c, runId), "forbidden");
      await expectCode(listComponents(c), "forbidden");
    }
    const o2 = await as("owner2", "wforce2");
    await expectCode(getRun(o2, runId), "not_found");
    await expectCode(payrollCsv(o2, runId), "not_found");
    await expectCode(generateLine(o2, runId, pid.ana), "not_found");
    await expectCode(assignComponent(o2, { requestKey: randomUUID(), componentId: transport, personId: otherPerson, startDate: T }), "not_found");
    // Reusing an id from another institution fails instead of touching it.
    await expectCode(createRun(o2, { requestKey: runId, name: "December", ...period }), "conflict");
    await modules({ contracts: false });
    await expectCode(getRun(await as("hr"), runId), "forbidden");
    await modules({ contracts: true, payroll: false });
    await expectCode(payrollCsv(await as("hr"), runId), "forbidden");
    await modules({ payroll: true });
  });
});

describe("workforce demo seed", () => {
  beforeAll(freshDb);

  it("adds contracts, attendance and a draft run once", async () => {
    const { seedDemo } = await import("@/server/dev/seed");
    const { seedWorkforce } = await import("@/server/dev/seed-workforce");
    const { systemTx } = await import("@/server/db");
    await seedDemo({ today: T });
    const [i] = await systemQuery<{ id: string }>("select id from institutions where slug='sunrise-demo'");
    await systemTx((tx) => seedWorkforce(tx, { today: T, institutionId: i.id }));
    await systemTx((tx) => seedWorkforce(tx, { today: T, institutionId: i.id })); // no-op
    const [hr] = await systemQuery<UserRow>("select * from users where email='sunrise.hr@demo.tamdan.test'");
    const ctx = await ctxFor(hr, "sunrise-demo", T);
    const runs = await listRuns(ctx);
    expect(runs).toHaveLength(1);
    const v = await getRun(ctx, runs[0].id);
    expect(v.lines.length).toBeGreaterThan(2);
    for (const l of v.lines) {
      const a = computeLine(l.pay_basis, l.rate_minor, l.units === null ? null : parseUnits(l.units), l.items);
      expect([l.base_minor, l.gross_minor, l.net_minor]).toEqual([a.baseMinor, a.grossMinor, a.netMinor]);
    }
    expect((await listContracts(ctx, { filter: "ending" })).total).toBe(1);
    expect((await staffMonthSummary(ctx, { month: T.slice(0, 7) })).rows.some((r) => r.late > 0)).toBe(true);
  });
});

describe("the month list", () => {
  it("offers two years, newest first, and keeps an older month that was asked for", () => {
    const list = recentMonths("2027-01", "2026-12");
    expect(list).toHaveLength(24);
    expect(list.slice(0, 3)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(list.at(-1)).toBe("2025-02");
    expect(recentMonths("2027-01", "2024-06").at(-1)).toBe("2024-06");
  });
});
