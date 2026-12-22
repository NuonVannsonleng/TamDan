// Milestone P3-1: HR approves leave and arranges cover.
// Dates: 2026-12-21 is a Monday. Working days are Monday to Friday.
import { beforeAll, describe, expect, it } from "vitest";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";
import { systemQuery, systemTx } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { addHoliday, addMeetingRule, assignTeacher, createSection, getSection, listSections } from "@/server/services/academics";
import { createEmployee, offboardEmployee } from "@/server/services/employees";
import { createStudent, enroll } from "@/server/services/students";
import { correctEntry, getRegister, myPendingRegisters, registerState, saveDraft, sessionsOn, submitRegister } from "@/server/services/attendance";
import * as leave from "@/server/services/leave";
import * as cover from "@/server/services/cover";
import { seedLeave } from "@/server/dev/seed-leave";

const MON = "2026-12-21";
const TUE = "2026-12-22";
const WED = "2026-12-23";
const THU = "2026-12-24";
const FRI = "2026-12-25";
const NEXT_MON = "2026-12-28";
const SECRET = "Confidential medical appointment";
const TYPE = "Zz medical leave";

let n = 0;
const key = () => `leave-test-key-${++n}`;
const moduleOn = (slug: string, on = true) => systemQuery(`update institutions set modules = modules || '{"leave": ${on}}' where slug=$1`, [slug]);

interface World {
  slug: string;
  users: Record<string, UserRow>;
  people: Record<string, string>;
  sections: Record<string, string>;
  learners: string[];
  types: { annual: string; medical: string; unlimited: string };
}

/** Teacher "ann" (07:30 daily), free substitute "ben", busy teacher "cat" (07:30 daily), "dan" without an account. */
async function world(slug: string): Promise<World> {
  const owner = await makeUser(`Owner ${slug}`);
  await makeInstitution(owner, slug);
  await moduleOn(slug);
  const o = await ctxFor(owner, slug, "2026-12-01");
  const [campus] = await listCampuses(o);
  const users: Record<string, UserRow> = { owner };
  const people: Record<string, string> = {};
  const staff: [string, string | null, boolean][] = [
    ["hr", "hr_officer", false],
    ["hr2", "hr_officer", false],
    ["dir", "director", false],
    ["ann", "teacher", true],
    ["ben", "teacher", true],
    ["cat", "teacher", true],
    ["staff", "staff", true],
    ["dan", null, true],
  ];
  for (const [k, role, educator] of staff) {
    const email = `${k}@${slug}.example.test`;
    people[k] = (await createEmployee(o, { employeeNumber: `E-${k}`, displayName: `${k} ${slug}`, jobTitle: "Post", isEducator: educator, campusIds: [campus.id], email, startDate: "2026-09-01" })).personId;
    if (!role) continue;
    users[k] = await makeUser(k, email);
    await acceptInvitation(users[k], tokenOf((await createInvitation(o, { email, role, personId: people[k] })).link));
  }
  const sections: Record<string, string> = {};
  for (const [name, who] of [
    ["7A", "ann"],
    ["7B", "cat"],
  ]) {
    const s = await createSection(o, { name: `Grade ${name}`, kind: "homeroom", campusId: campus.id });
    for (const weekday of [1, 2, 3, 4, 5]) await addMeetingRule(o, { sectionId: s.id, weekday, startTime: "07:30", endTime: "08:00" });
    await assignTeacher(o, { sectionId: s.id, personId: people[who], startDate: "2026-09-01" });
    sections[name] = s.id;
  }
  const learners: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const s = await createStudent(o, { studentNumber: `S-${i}`, displayName: `Pupil ${i}`, campusId: campus.id });
    await enroll(o, { personId: s.personId, sectionId: sections["7A"], startDate: "2026-09-01" });
    learners.push(s.personId);
  }
  const hr = await ctxFor(users.hr, slug, MON);
  const types = {
    annual: (await leave.createLeaveType(hr, { name: "Annual", isPaid: "on", allowanceDays: "5" })).id,
    medical: (await leave.createLeaveType(hr, { name: TYPE, isPaid: true, allowanceDays: "", reasonRequired: "on" })).id,
    unlimited: (await leave.createLeaveType(hr, { name: "Unpaid", isPaid: "", allowanceDays: null })).id,
  };
  return { slug, users, people, sections, learners, types };
}

const at = (w: World, who: string, day = MON) => ctxFor(w.users[who], w.slug, day);
const ask = async (w: World, who: string, d: Record<string, unknown>, day = MON) =>
  leave.requestLeave(await at(w, who, day), { leaveTypeId: w.types.annual, startDate: MON, endDate: MON, requestKey: key(), ...d });
const approve = async (w: World, who: string, requestId: string, version = 1) => leave.decideLeave(await at(w, who), { requestId, version, decision: "approve" });
const fieldsOf = (e: unknown) => (e as { fields?: Record<string, string> }).fields ?? {};
const keyOf = (e: unknown) => (e as { messageKey?: string }).messageKey;

describe("working days and leave years", () => {
  it("skips weekends and holidays, counts half days and names the leave year", () => {
    const wd = [1, 2, 3, 4, 5];
    const days = (a: string, b: string, p: leave.DayPart, h: string[] = []) => leave.workingDays(a, b, p, wd, new Set(h)).reduce((t, x) => t + x.portion, 0);
    expect(days(WED, NEXT_MON, "full")).toBe(4);
    expect(days(WED, NEXT_MON, "full", [THU])).toBe(3);
    expect(days(WED, WED, "am")).toBe(0.5);
    expect(days("2026-12-26", "2026-12-27", "full")).toBe(0);
    expect(leave.leaveYearOf("2026-08-31", 9)).toBe(2025);
    expect(leave.leaveYearOf("2026-09-01", 9)).toBe(2026);
    expect(leave.leaveYearRange(2027, 3)).toEqual({ start: "2027-03-01", end: "2028-02-29" });
    expect(leave.leaveYearRange(2026, 1)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  });
});

describe("requests", () => {
  let w: World;
  beforeAll(async () => {
    await freshDb();
    w = await world("req");
    const o = await at(w, "owner");
    await addHoliday(o, { date: THU, name: "Synthetic holiday" });
    const other = await addCampus(o, "Second campus");
    await addHoliday(o, { date: FRI, name: "Other campus only", campusId: other.id });
  });
  const problem = async (who: string, d: Record<string, unknown>) => Object.values(fieldsOf(await expectCode(ask(w, who, d), "validation")))[0];

  it("freezes the working days, using only holidays that apply to the person", async () => {
    const ann = await at(w, "ann");
    const input = { leaveTypeId: w.types.annual, startDate: WED, endDate: NEXT_MON };
    expect(await leave.previewLeave(ann, input)).toMatchObject({ days: 3, remaining: 5, remainingAfter: 2, problem: null });
    expect((await leave.myLeave(ann)).requests).toEqual([]); // a preview writes nothing

    const requestKey = key();
    const r = await leave.requestLeave(ann, { ...input, requestKey });
    expect(r.days).toBe(3);
    const rows = await systemQuery<{ date: string }>("select date from leave_request_days where request_id=$1 order by date", [r.id]);
    expect(rows.map((x) => x.date)).toEqual([WED, FRI, NEXT_MON]);

    // A retry returns the first result; the same key with other details is refused.
    expect(await leave.requestLeave(ann, { ...input, requestKey })).toEqual({ id: r.id, days: 3, replayed: true });
    await expectCode(leave.requestLeave(ann, { ...input, endDate: WED, requestKey }), "conflict");
    await expectCode(leave.requestLeave(await at(w, "ben"), { ...input, requestKey }), "conflict");
    expect((await leave.myLeave(ann)).requests).toHaveLength(1);

    // A holiday added later doesn't change a request that was already sent.
    await addHoliday(await at(w, "owner"), { date: NEXT_MON, name: "Added later" });
    expect((await leave.getLeaveRequest(ann, r.id)).days).toBe(3);
  });

  it("refuses overlap, zero days, too many days, past dates and leave-year crossings", async () => {
    // ann has 3 days waiting out of 5.
    expect(await problem("ann", { startDate: FRI, endDate: FRI })).toBe("leave.error.overlap");
    expect(await problem("ann", { startDate: MON, endDate: TUE, dayPart: "am" })).toBe("leave.error.halfDay");
    expect(await problem("ann", { startDate: "2026-12-29", endDate: "2026-12-31" })).toBe("leave.error.overAllowance");
    expect(await problem("ben", { startDate: THU, endDate: THU })).toBe("leave.error.noWorkingDays");
    expect(await problem("ben", { startDate: "2026-12-26", endDate: "2026-12-27" })).toBe("leave.error.noWorkingDays");
    expect(await problem("ben", { startDate: "2026-12-18", endDate: "2026-12-18" })).toBe("leave.error.past");
    expect(await problem("ben", { startDate: "2026-12-30", endDate: "2027-01-04" })).toBe("leave.error.crossesYear");
    expect(await problem("ben", { startDate: WED, endDate: MON })).toBe("leave.error.dateOrder");
    expect(await problem("ben", { leaveTypeId: w.types.medical })).toBe("leave.error.reasonRequired");
    // Exactly the remaining two days is fine, and no limit means no limit.
    await ask(w, "ann", { startDate: "2026-12-30", endDate: "2026-12-31" });
    expect((await leave.previewLeave(await at(w, "ben"), { leaveTypeId: w.types.unlimited, startDate: MON, endDate: "2026-12-31" })).remaining).toBeNull();
    // Morning and afternoon of the same day are two different half days.
    await ask(w, "cat", { startDate: WED, endDate: WED, dayPart: "am" });
    await ask(w, "cat", { startDate: WED, endDate: WED, dayPart: "pm" });
    expect(await problem("cat", { startDate: WED, endDate: WED, dayPart: "pm" })).toBe("leave.error.overlap");
    expect((await leave.myLeave(await at(w, "cat"))).balances.find((b) => b.type_id === w.types.annual)).toMatchObject({ pending: 1, remaining: 4 });
  });

  it("two requests at the same moment can't both use the last days", async () => {
    const ben = await at(w, "ben");
    const send = (d: string, e: string) => leave.requestLeave(ben, { leaveTypeId: w.types.annual, startDate: d, endDate: e, requestKey: key() });
    const results = await Promise.allSettled([send("2027-02-01", "2027-02-03"), send("2027-02-08", "2027-02-10")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("uses a personal allowance for one leave year; nobody sets their own", async () => {
    const hr = await at(w, "hr");
    const annual = async (who: string) => (await leave.myLeave(await at(w, who))).balances.find((b) => b.type_id === w.types.annual);
    await leave.setAllowance(hr, { personId: w.people.ben, leaveTypeId: w.types.annual, leaveYear: 2026, days: "1.5" });
    expect((await leave.previewLeave(await at(w, "ben"), { leaveTypeId: w.types.annual, startDate: MON, endDate: TUE })).problem?.key).toBe("leave.error.overAllowance");
    expect((await leave.previewLeave(await at(w, "ben"), { leaveTypeId: w.types.annual, startDate: "2027-01-04", endDate: "2027-01-05" })).allowance).toBe(5);
    await expectCode(leave.setAllowance(hr, { personId: w.people.ben, leaveTypeId: w.types.annual, leaveYear: 2026, days: "1.3" }), "validation");
    expect(keyOf(await expectCode(leave.setAllowance(hr, { personId: w.people.hr, leaveTypeId: w.types.annual, leaveYear: 2026, days: "50" }), "forbidden"))).toBe("leave.error.ownAllowance");
    expect(await annual("ben")).toMatchObject({ allowance: 1.5, personal: true });
    await leave.setAllowance(hr, { personId: w.people.ben, leaveTypeId: w.types.annual, leaveYear: 2026, days: "" });
    expect((await leave.listBalances(hr, { q: "ben" })).rows[0].balances.find((b) => b.type_id === w.types.annual)).toMatchObject({ allowance: 5, personal: false });
  });

  it("HR records past leave for an employee; others can't", async () => {
    const past = { personId: w.people.ben, startDate: "2026-12-14", endDate: "2026-12-14" };
    const r = await ask(w, "hr", past);
    expect(await leave.getLeaveRequest(await at(w, "ben"), r.id)).toMatchObject({ is_own: true, recorded: true, days: 1 });
    await expectCode(ask(w, "cat", past), "forbidden");
    await expectCode(ask(w, "dir", past), "forbidden");
    expect(await problem("hr", { startDate: "2026-12-14", endDate: "2026-12-14" })).toBe("leave.error.past");
  });

  it("types: names are unique, paid can't flip while in use, archived types can't be requested", async () => {
    const hr = await at(w, "hr");
    expect(fieldsOf(await expectCode(leave.createLeaveType(hr, { name: "annual", isPaid: true }), "validation")).name).toBe("leave.error.typeName");
    await expectCode(leave.updateLeaveType(hr, w.types.annual, { name: "Annual", isPaid: false, allowanceDays: 5 }), "conflict");
    await leave.updateLeaveType(hr, w.types.annual, { name: "Annual leave", isPaid: true, allowanceDays: 5 });
    const t = await leave.createLeaveType(hr, { name: "Temporary", isPaid: true });
    await leave.setLeaveTypeArchived(hr, t.id, true);
    expect(await problem("ben", { leaveTypeId: t.id })).toBe("leave.error.type");
    await expectCode(leave.createLeaveType(await at(w, "dir"), { name: "X" }), "forbidden");
    await expectCode(leave.createLeaveType(await at(w, "ann"), { name: "X" }), "forbidden");
  });

  it("the leave year follows the institution's start month", async () => {
    const hr = await at(w, "hr");
    await leave.saveLeaveSettings(hr, { leaveYearStartMonth: "9" });
    const ben = await at(w, "ben");
    expect((await leave.myLeave(ben)).year).toEqual({ year: 2026, start: "2026-09-01", end: "2027-08-31" });
    expect((await leave.previewLeave(ben, { leaveTypeId: w.types.unlimited, startDate: "2026-12-30", endDate: "2027-01-04" })).problem).toBeNull();
    expect((await leave.previewLeave(ben, { leaveTypeId: w.types.unlimited, startDate: "2027-08-31", endDate: "2027-09-01" })).problem?.key).toBe("leave.error.crossesYear");
  });
});

describe("decisions", () => {
  let w: World;
  beforeAll(async () => {
    await freshDb();
    w = await world("dec");
  });

  it("nobody decides their own request, even the owner; declining needs a note; versions must match", async () => {
    // Give the owner an employee record.
    const o = await at(w, "owner");
    await systemQuery("insert into employee_profiles (institution_id, person_id, employee_number, job_title) values ($1,$2,'E-own','Owner')", [o.institution.id, o.personId]);
    const own = await ask(w, "owner", {});
    const hrOwn = await ask(w, "hr", {});
    expect(keyOf(await expectCode(approve(w, "owner", own.id), "forbidden"))).toBe("leave.error.ownRequest");
    expect(keyOf(await expectCode(approve(w, "hr", hrOwn.id), "forbidden"))).toBe("leave.error.ownRequest");
    expect((await leave.getLeaveRequest(await at(w, "hr"), hrOwn.id)).can.decide).toBe(false);
    await approve(w, "hr2", hrOwn.id);
    await approve(w, "hr", own.id);
    expect(keyOf(await expectCode(leave.cancelLeave(await at(w, "hr"), { requestId: hrOwn.id, version: 2, reason: "changed plans" }), "forbidden"))).toBe("leave.error.ownRequest");

    const r = await ask(w, "ben", {});
    expect(fieldsOf(await expectCode(leave.decideLeave(await at(w, "hr"), { requestId: r.id, version: 1, decision: "decline", note: "  " }), "validation")).note).toBe("leave.error.noteRequired");
    await expectCode(approve(w, "dir", r.id), "forbidden");
    await expectCode(approve(w, "ann", r.id), "forbidden");
    await leave.decideLeave(await at(w, "hr"), { requestId: r.id, version: 1, decision: "decline", note: "Exam week" });
    // A second officer still looking at version 1 gets a conflict, not a silent overwrite.
    expect(keyOf(await expectCode(approve(w, "hr2", r.id), "conflict"))).toBe("leave.error.changed");
    const seen = await leave.getLeaveRequest(await at(w, "ben"), r.id);
    expect(seen.status).toBe("declined");
    expect(seen.events.map((e) => [e.from_status, e.to_status, e.note])).toEqual([
      [null, "pending", null],
      ["pending", "declined", "Exam week"],
    ]);
    expect((await leave.leaveNotices(await at(w, "ben"))).map((x) => x.status)).toEqual(["declined"]);
    // Colleagues and directors can't open it.
    for (const who of ["cat", "dir"]) await expectCode(leave.getLeaveRequest(await at(w, who), r.id), "not_found");
  });

  it("the requester withdraws while waiting; days return to the balance", async () => {
    const cat = await at(w, "cat");
    const r = await ask(w, "cat", {});
    await expectCode(leave.withdrawLeave(await at(w, "ben"), { requestId: r.id, version: 1 }), "not_found");
    await expectCode(leave.withdrawLeave(await at(w, "hr"), { requestId: r.id, version: 1 }), "forbidden");
    await leave.withdrawLeave(cat, { requestId: r.id, version: 1 });
    expect((await leave.myLeave(cat)).balances.find((b) => b.type_id === w.types.annual)!.remaining).toBe(5);
    await expectCode(approve(w, "hr", r.id), "conflict");
  });

  it("an allowance lowered after the request blocks approval", async () => {
    const r = await ask(w, "dir", { startDate: WED, endDate: FRI });
    await leave.setAllowance(await at(w, "hr"), { personId: w.people.dir, leaveTypeId: w.types.annual, leaveYear: 2026, days: 1 });
    expect(keyOf(await expectCode(approve(w, "hr", r.id), "conflict"))).toBe("leave.error.overAllowanceNow");
  });

  it("campus-scoped HR sees and decides only their own campuses, and can't change the rules", async () => {
    const other = await addCampus(await at(w, "owner"), "North");
    await systemQuery("update role_grants set campus_id=$2 where membership_id=$1 and role='hr_officer'", [(await at(w, "hr2")).membershipId, other.id]);
    const scoped = await at(w, "hr2");
    const r = await ask(w, "cat", { startDate: WED, endDate: WED });
    // The owner's record has no campus yet, so scoped staff see it, as in the staff directory.
    expect((await leave.listLeaveRequests(scoped)).rows.map((x) => x.employee_number)).toEqual(["E-own"]);
    await expectCode(leave.getLeaveRequest(scoped, r.id), "not_found");
    await expectCode(approve(w, "hr2", r.id), "not_found");
    await expectCode(leave.createLeaveType(scoped, { name: "Mine" }), "forbidden");
    await expectCode(leave.setAllowance(scoped, { personId: w.people.cat, leaveTypeId: w.types.annual, leaveYear: 2026, days: 9 }), "not_found");
    expect((await cover.listCoverSessions(scoped)).rows).toEqual([]);
  });
});

describe("leave to cover to register", () => {
  let w: World;
  let requestId: string;
  let sessions: cover.AwaySession[];
  const marks = () => w.learners.map((personId) => ({ personId, status: "present" as const }));
  const assign = async (who: string, s: cover.AwaySession, to: string, currentCoverId = "", day = MON) =>
    cover.assignCover(await at(w, who, day), { sessionId: s.session_id, absentPersonId: w.people.ann, coverPersonId: w.people[to], currentCoverId });
  const activeCover = async (sessionId: string) => (await systemQuery<{ id: string }>("select id from cover_assignments where session_id=$1 and status='assigned'", [sessionId]))[0]?.id;
  beforeAll(async () => {
    await freshDb();
    w = await world("cov");
  });

  it("HR approves with uncovered classes and the count stays visible", async () => {
    requestId = (await ask(w, "ann", { leaveTypeId: w.types.medical, reason: SECRET, startDate: WED, endDate: FRI })).id;
    const hr = await at(w, "hr");
    const before = await leave.getLeaveRequest(hr, requestId);
    expect(before.reason).toBe(SECRET);
    expect(before.sessions.map((s) => s.date)).toEqual([WED, THU, FRI]);
    expect((await cover.listCoverSessions(await at(w, "dir"))).rows).toEqual([]); // nothing to cover yet
    expect((await approve(w, "hr", requestId)).uncovered).toBe(3);
    expect((await leave.listLeaveRequests(hr, { status: "approved" })).rows[0].uncovered).toBe(3);
    expect((await leave.leaveNotices(await at(w, "ann"))).map((x) => x.status)).toEqual(["approved"]);
  });

  it("a director arranges cover without learning the type or the reason", async () => {
    const dir = await at(w, "dir");
    const list = await cover.listCoverSessions(dir);
    sessions = list.rows;
    expect(list.uncovered).toBe(3);
    const options = await cover.getCoverOptions(dir, sessions[0].session_id, w.people.ann);
    expect(options.available.map((c) => [c.person_id, c.register_access])).toEqual([
      [w.people.ben, "ok"],
      [w.people.dan, "noAccount"],
      [w.people.staff, "noRole"],
    ]);
    // cat teaches 7B at the same time.
    expect(options.unavailable).toMatchObject([{ person_id: w.people.cat, reasons: [{ kind: "teaches", section: "Grade 7B" }] }]);
    const assigned = await assign("dir", sessions[0], "ben");

    const coverObjects = [list, options, assigned, await cover.listCoverSessions(dir)];
    expect(JSON.stringify(coverObjects)).not.toMatch(/leave_type|leave_request|"reason"|is_paid|decision/);
    const everything = JSON.stringify([
      ...coverObjects,
      await getRegister(dir, sessions[0].session_id),
      await sessionsOn(dir, WED),
      [...(await cover.visibleCovers(dir, MON, FRI))],
      // Directors can read the audit log.
      await systemQuery("select action, target_type, details from audit_events where action like 'leave.%' or action like 'cover.%'"),
    ]);
    for (const secret of [SECRET, TYPE, "medical", w.types.medical, requestId]) expect(everything).not.toContain(secret);
    for (const call of [leave.listLeaveRequests, leave.listBalances, leave.leaveEmployees, leave.getLeaveSettings]) await expectCode(call(dir), "forbidden");
    await expectCode(leave.getLeaveRequest(dir, requestId), "not_found");
  });

  it("refuses clashes, people on leave, non-educators and stale screens; repeating is harmless", async () => {
    const [wed, thu] = sessions;
    expect(keyOf(await expectCode(assign("hr", thu, "cat"), "conflict"))).toBe("leave.cover.error.clash");
    expect(fieldsOf(await expectCode(assign("hr", thu, "hr2"), "validation")).coverPersonId).toBe("leave.cover.error.notEligible");
    await expectCode(assign("hr", thu, "ann"), "validation");
    await expectCode(assign("ann", thu, "ben"), "forbidden");
    // Same assignment again: the first one comes back. Another person from a stale screen: conflict.
    expect((await assign("hr", wed, "ben")).replayed).toBe(true);
    // The same person with a new note is a real change, never silently dropped.
    const noted = await cover.assignCover(await at(w, "hr"), { sessionId: wed.session_id, absentPersonId: w.people.ann, coverPersonId: w.people.ben, currentCoverId: await activeCover(wed.session_id), note: "Lesson plan in room 4" });
    expect(noted.replayed).toBe(false);
    expect((await cover.myCoverSessions(await at(w, "ben"), WED, WED)).map((c) => c.note)).toEqual(["Lesson plan in room 4"]);
    expect(keyOf(await expectCode(assign("hr", wed, "dan"), "conflict"))).toBe("leave.cover.error.changed");
    await approve(w, "hr", (await ask(w, "ben", { startDate: THU, endDate: THU, dayPart: "am" })).id);
    expect(keyOf(await expectCode(assign("hr", thu, "ben"), "conflict"))).toBe("leave.cover.error.away");
    // Two classes at the same time can't both have ben: cat goes away on Wednesday too.
    await approve(w, "hr", (await ask(w, "cat", { startDate: WED, endDate: WED })).id);
    const hr = await at(w, "hr");
    const catSession = (await cover.listCoverSessions(hr)).rows.find((s) => s.absent_person_id === w.people.cat)!;
    const o = await cover.getCoverOptions(hr, catSession.session_id, w.people.cat);
    expect(o.unavailable.find((x) => x.person_id === w.people.ben)!.reasons[0].kind).toBe("covers");
    await expectCode(cover.assignCover(hr, { sessionId: catSession.session_id, absentPersonId: w.people.cat, coverPersonId: w.people.ben }), "conflict");
  });

  it("the substitute gets that register from the session date and nothing else", async () => {
    const id = sessions[0].session_id;
    // Before the date: visible in the timetable, but the register stays closed.
    const early = await at(w, "ben", TUE);
    expect(await cover.myCoverSessions(early, MON, FRI)).toMatchObject([{ id, absent_name: "ann cov", can_open_register: false }]);
    await expectCode(getRegister(early, id), "not_found");
    await expectCode(saveDraft(early, { sessionId: id, baseVersion: 0, marks: [] }), "forbidden");

    const ben = await at(w, "ben", WED);
    expect(ben.teachingSectionIds).toEqual([]);
    expect(await cover.myCoverSessions(ben, MON, FRI)).toMatchObject([{ id, can_open_register: true }]);
    expect(await sessionsOn(ben, WED, { mine: true })).toMatchObject([{ id, can_take: true, cover_for: ["ann cov"], covered_by: ["ben cov"] }]);
    expect(await myPendingRegisters(ben, MON, WED)).toMatchObject([{ id, cover_for: ["ann cov"] }]);
    await expectCode(getSection(ben, w.sections["7A"]), "not_found");
    expect(await listSections(ben)).toEqual([]);
    await expectCode(getRegister(await at(w, "ben", THU), sessions[1].session_id), "not_found");

    // Another teacher can't, and the absent teacher keeps normal access.
    const cat = await at(w, "cat", WED);
    await expectCode(getRegister(cat, id), "not_found");
    await expectCode(submitRegister(cat, { sessionId: id, baseVersion: 0, submitKey: "cat-submit-key", marks: marks() }), "forbidden");
    expect((await getRegister(await at(w, "ann", WED), id)).access).toEqual({ take: true, correct: true });

    const draft = await saveDraft(ben, { sessionId: id, baseVersion: 0, marks: marks() });
    const submit = { sessionId: id, baseVersion: draft.version, submitKey: "ben-submit-key", marks: marks() };
    expect((await submitRegister(ben, submit)).replay).toBe(false);
    expect((await submitRegister(ben, submit)).replay).toBe(true);
    const view = await getRegister(await at(w, "dir", WED), id);
    expect(view.register).toMatchObject({ status: "submitted", submitted_by_name: "ben" });
    expect(view.covers).toEqual([{ cover_person_id: w.people.ben, cover_name: "ben cov", absent_name: "ann cov" }]);
    // Corrections stay with the teacher and the office.
    const mine = await getRegister(ben, id);
    expect(mine.access).toEqual({ take: true, correct: false });
    await expectCode(correctEntry(ben, { entryId: mine.entries[0].entry_id, newStatus: "late", reason: "Came later" }), "forbidden");
    // A submitted register closes the question of who covers.
    expect(keyOf(await expectCode(assign("hr", sessions[0], "dan", await activeCover(id), WED), "conflict"))).toBe("leave.cover.error.submitted");
  });

  it("access ends after the grace period, and at once when cover is cancelled", async () => {
    const id = sessions[0].session_id;
    expect(cover.COVER_GRACE_DAYS).toBe(3);
    expect((await getRegister(await at(w, "ben", "2026-12-26"), id)).session.id).toBe(id);
    const late = await at(w, "ben", "2026-12-27");
    await expectCode(getRegister(late, id), "not_found");
    await expectCode(registerState(late, id), "not_found");
    expect(await sessionsOn(late, WED, { mine: true })).toEqual([]);

    const fri = sessions[2];
    const a = await assign("dir", fri, "ben");
    const onDay = await at(w, "ben", FRI);
    expect((await getRegister(onDay, fri.session_id)).access.take).toBe(true);
    await expectCode(cover.cancelCover(await at(w, "ben"), a.id), "forbidden");
    await cover.cancelCover(await at(w, "dir"), a.id);
    await expectCode(getRegister(onDay, fri.session_id), "not_found");
    await expectCode(submitRegister(onDay, { sessionId: fri.session_id, baseVersion: 0, submitKey: "after-cancel", marks: marks() }), "forbidden");
    expect((await cover.listCoverSessions(await at(w, "dir"))).rows.find((r) => r.session_id === fri.session_id)!.needs_cover).toBe(true);
    // Too late to assign once a substitute could no longer open the register.
    expect(keyOf(await expectCode(assign("dir", fri, "ben", "", "2026-12-29"), "conflict"))).toBe("leave.cover.error.tooOld");
  });

  it("a substitute without the teacher role or an account can be assigned, clearly flagged and without a register", async () => {
    const fri = sessions[2];
    const first = await assign("dir", fri, "staff");
    expect(first.registerAccess).toBe("noRole");
    await expectCode(getRegister(await at(w, "staff", FRI), fri.session_id), "not_found");
    const second = await assign("dir", fri, "dan", first.id);
    expect(second.registerAccess).toBe("noAccount");
    expect((await systemQuery<{ status: string }>("select status from cover_assignments where id=$1", [first.id]))[0].status).toBe("cancelled");
    expect((await leave.getLeaveRequest(await at(w, "ann"), requestId)).sessions.map((s) => s.cover?.name ?? null)).toEqual(["ben cov", null, "dan cov"]);
    // Uncovered first.
    const flags = (await cover.listCoverSessions(await at(w, "dir"), { days: 7 })).rows.map((r) => r.needs_cover);
    expect(flags).toContain(true);
    expect(flags).toContain(false);
    expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));
  });

  it("a substitute who goes on leave frees the class again", async () => {
    const fri = sessions[2];
    await assign("hr", fri, "ben", await activeCover(fri.session_id));
    const r = await ask(w, "ben", { startDate: FRI, endDate: FRI });
    expect((await leave.getLeaveRequest(await at(w, "hr"), r.id)).covering).toMatchObject([{ section_name: "Grade 7A", date: FRI }]);
    expect(await approve(w, "hr", r.id)).toMatchObject({ releasedCovers: 1 });
    expect((await cover.listCoverSessions(await at(w, "dir"))).rows.find((x) => x.session_id === fri.session_id)!.cover).toBeNull();
  });

  it("cancelling approved leave needs a reason and ends its cover from today on", async () => {
    const hr = await at(w, "hr", THU);
    const [wed, , fri] = sessions;
    await assign("hr", fri, "dan", "", THU);
    await expectCode(leave.cancelLeave(hr, { requestId, version: 2, reason: "" }), "validation");
    await expectCode(leave.cancelLeave(hr, { requestId, version: 1, reason: "Back early" }), "conflict");
    expect(await leave.cancelLeave(hr, { requestId, version: 2, reason: "Back early" })).toEqual({ cancelledCovers: 1 });
    const covers = await systemQuery<{ session_id: string }>("select session_id from cover_assignments where status='assigned' and absent_person_id=$1", [w.people.ann]);
    expect(covers.map((c) => c.session_id)).toEqual([wed.session_id]); // Wednesday was already taught
    expect((await cover.listCoverSessions(await at(w, "dir", THU))).rows).toEqual([]);
    expect((await leave.getLeaveRequest(await at(w, "ann"), requestId)).events.at(-1)).toMatchObject({ to_status: "cancelled", note: "Back early" });
  });

  it("audits every step without reasons or notes", async () => {
    const actions = (await systemQuery<{ action: string }>("select action from audit_events where target_id=$1", [requestId])).map((a) => a.action).sort();
    expect(actions).toEqual(["leave.approved", "leave.cancelled", "leave.requested"]);
    expect(JSON.stringify(await systemQuery("select details from audit_events"))).not.toMatch(/Confidential|Back early|medical/);
  });

  it("an offboarded substitute loses access even with a context built before", async () => {
    await approve(w, "hr", (await ask(w, "ann", { startDate: "2026-12-29", endDate: "2026-12-29" })).id);
    const s = (await cover.listCoverSessions(await at(w, "hr"))).rows.find((r) => r.date === "2026-12-29")!;
    await assign("hr", s, "ben");
    const ben = await at(w, "ben", s.date);
    expect((await getRegister(ben, s.session_id)).access.take).toBe(true);
    await offboardEmployee(await at(w, "owner"), w.people.ben, {});
    await expectCode(getRegister(ben, s.session_id), "not_found");
  });
});

describe("half days, isolation and module off", () => {
  let a: World;
  let b: World;
  beforeAll(async () => {
    await freshDb();
    a = await world("isoa");
    b = await world("isob");
  });

  it("a morning off affects classes that start before 12:00 only", async () => {
    await addMeetingRule(await at(a, "owner"), { sectionId: a.sections["7A"], weekday: 3, startTime: "12:00", endTime: "13:00" });
    const hr = await at(a, "hr");
    const starts = async (dayPart: string) => (await leave.getLeaveRequest(hr, (await ask(a, "ann", { startDate: WED, endDate: WED, dayPart })).id)).sessions.map((s) => s.start_time.slice(0, 5));
    expect(await starts("am")).toEqual(["07:30"]);
    expect(await starts("pm")).toEqual(["12:00"]);
  });

  it("another institution's ids are not found", async () => {
    const r = await ask(b, "ann", { startDate: WED, endDate: WED });
    await approve(b, "hr", r.id);
    const [s] = (await cover.listCoverSessions(await at(b, "dir"))).rows;
    const hr = await at(a, "hr");
    await expectCode(leave.getLeaveRequest(hr, r.id), "not_found");
    await expectCode(leave.decideLeave(hr, { requestId: r.id, version: 2, decision: "approve" }), "not_found");
    await expectCode(leave.cancelLeave(hr, { requestId: r.id, version: 2, reason: "not mine" }), "not_found");
    await expectCode(leave.updateLeaveType(hr, b.types.annual, { name: "Taken over", isPaid: true }), "not_found");
    await expectCode(leave.setLeaveTypeArchived(hr, b.types.annual, true), "not_found");
    await expectCode(leave.setAllowance(hr, { personId: b.people.ann, leaveTypeId: a.types.annual, leaveYear: 2026, days: 1 }), "not_found");
    await expectCode(leave.setAllowance(hr, { personId: a.people.ann, leaveTypeId: b.types.annual, leaveYear: 2026, days: 1 }), "not_found");
    await expectCode(ask(a, "hr", { personId: b.people.ann }), "not_found");
    await expectCode(ask(a, "ann", { leaveTypeId: b.types.annual }), "validation");
    await expectCode(cover.getCoverOptions(hr, s.session_id, b.people.ann), "not_found");
    await expectCode(cover.assignCover(hr, { sessionId: s.session_id, absentPersonId: b.people.ann, coverPersonId: a.people.ben }), "not_found");
    // A person from another institution is simply not eligible.
    const hrB = await at(b, "hr");
    await expectCode(cover.assignCover(hrB, { sessionId: s.session_id, absentPersonId: b.people.ann, coverPersonId: a.people.ben }), "validation");
    const c = await cover.assignCover(hrB, { sessionId: s.session_id, absentPersonId: b.people.ann, coverPersonId: b.people.ben });
    await expectCode(cover.cancelCover(hr, c.id), "not_found");
  });

  it("everything is off with the module, including a substitute's access", async () => {
    const [s] = (await cover.listCoverSessions(await at(b, "dir"))).rows;
    expect((await getRegister(await at(b, "ben", WED), s.session_id)).access.take).toBe(true);
    await moduleOn("isob", false);
    const hr = await at(b, "hr");
    const calls: (() => Promise<unknown>)[] = [
      () => leave.listLeaveTypes(hr),
      () => leave.getLeaveSettings(hr),
      () => leave.saveLeaveSettings(hr, { leaveYearStartMonth: 1 }),
      () => leave.createLeaveType(hr, { name: "X" }),
      () => leave.updateLeaveType(hr, b.types.annual, { name: "X" }),
      () => leave.setLeaveTypeArchived(hr, b.types.annual, true),
      () => leave.setAllowance(hr, {}),
      () => leave.myLeave(hr),
      () => leave.listBalances(hr),
      () => leave.leaveEmployees(hr),
      () => leave.previewLeave(hr, {}),
      () => leave.requestLeave(hr, {}),
      () => leave.decideLeave(hr, {}),
      () => leave.cancelLeave(hr, {}),
      () => leave.withdrawLeave(hr, {}),
      () => leave.listLeaveRequests(hr),
      () => leave.getLeaveRequest(hr, s.session_id),
      () => cover.listCoverSessions(hr),
      () => cover.getCoverOptions(hr, s.session_id, b.people.ann),
      () => cover.assignCover(hr, {}),
      () => cover.cancelCover(hr, s.session_id),
    ];
    for (const c of calls) expect(keyOf(await expectCode(c(), "forbidden"))).toBe("error.moduleDisabled");
    const ben = await at(b, "ben", WED);
    await expectCode(getRegister(ben, s.session_id), "not_found");
    expect(await sessionsOn(ben, WED, { mine: true })).toEqual([]);
    expect(await cover.myCoverSessions(ben, MON, FRI)).toEqual([]);
    expect(await leave.leaveNotices(ben)).toEqual([]);
  });

  it("the demo seed gives HR a queue and the substitute a class", async () => {
    const institutionId = (await at(a, "owner")).institution.id;
    await systemTx((tx) =>
      seedLeave(tx, {
        today: MON,
        institutionId,
        hrUserId: a.users.hr.id,
        awayPersonId: a.people.cat,
        awayUserId: a.users.cat.id,
        requesterPersonId: a.people.staff,
        requesterUserId: a.users.staff.id,
        substitutePersonId: a.people.ben,
      }),
    );
    const hr = await at(a, "hr");
    expect((await leave.listLeaveRequests(hr, { status: "pending", q: "staff" })).rows).toHaveLength(1);
    const list = await cover.listCoverSessions(hr);
    const covered = list.rows.find((r) => r.cover)!;
    expect([covered.cover!.person_id, covered.date]).toEqual([a.people.ben, MON]);
    expect(list.uncovered).toBeGreaterThan(0);
    expect((await getRegister(await at(a, "ben"), covered.session_id)).access.take).toBe(true);
  });
});
