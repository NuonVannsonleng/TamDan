// Registration (phase 2 milestone 4): prerequisites, add/drop windows, credit limits, clashes,
// capacity race, idempotent request keys, staff overrides, module switch and tenant isolation.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createPeriod, createCourse, createSection, addMeetingRule } from "@/server/services/academics";
import { createStudent } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import {
  addPrerequisite,
  addSection,
  checkAdd,
  dateToZonedLocal,
  dropSection,
  overrideAdd,
  overrideDrop,
  removePrerequisite,
  saveWindow,
  studentOverview,
  windowRoster,
  zonedLocalToDate,
  type Reason,
} from "@/server/services/registration";
import { systemQuery } from "@/server/db";
import { addDays, todayInTz } from "@/lib/dates";
import type { WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";

const TZ = "Asia/Phnom_Penh";
const HOUR = 3_600_000;
const local = (offsetMs: number) => dateToZonedLocal(new Date(Date.now() + offsetMs), TZ);
const codes = (r: { reasons: Reason[] }) => r.reasons.map((x) => x.code).sort();
const reasonsOf = (e: unknown) => ((e as { data?: { reasons?: Reason[] } }).data?.reasons ?? []).map((r) => r.code).sort();

describe("time zone helpers", () => {
  it("interpret local date-times in the institution time zone", () => {
    // Phnom Penh is UTC+7 all year.
    expect(zonedLocalToDate("2027-01-10T08:00", TZ).toISOString()).toBe("2027-01-10T01:00:00.000Z");
    expect(dateToZonedLocal(new Date("2027-01-10T01:00:00Z"), TZ)).toBe("2027-01-10T08:00");
  });
});

describe("course registration", () => {
  const today = todayInTz(TZ);
  let o: WorkspaceCtx;
  let campusId: string;
  let periodId: string;
  const course: Record<string, string> = {};
  const sec: Record<string, string> = {};
  const person: Record<string, string> = {};
  const user: Record<string, UserRow> = {};
  const stu = (k: string) => ctxFor(user[k], "uni");
  let other: { sectionId: string; courseId: string; periodId: string; personId: string };

  const result = (personId: string, courseId: string, percent: number, passed = true) =>
    systemQuery(
      `insert into course_results (institution_id, person_id, course_id, title, percent, passed, status)
       select institution_id, $1, $2, 'Synthetic result', $3, $4, 'final' from courses where id = $2`,
      [personId, courseId, percent, passed],
    );

  beforeAll(async () => {
    await freshDb();
    const owner = await makeUser("Reg Owner");
    await makeInstitution(owner, "uni", "university");
    o = await ctxFor(owner, "uni");
    campusId = (await listCampuses(o))[0].id;
    periodId = (await createPeriod(o, { name: "Semester X", kind: "semester", startDate: addDays(today, -20), endDate: addDays(today, 120) })).id;
    const mk = async (code: string, name: string, credits: number) => (course[code] = (await createCourse(o, { code, name, credits }))!.id);
    await mk("CS100", "Intro to Programming", 3);
    await mk("CS200", "Data Structures", 3);
    await mk("ENG101", "English 101", 3);
    await mk("MATH101", "Mathematics 101", 4);
    await mk("ART101", "Art 101", 2);
    const section = async (key: string, code: string, weekday: number, start: string, end: string, capacity?: number) => {
      sec[key] = (await createSection(o, { name: `${code} ${key}`, kind: "section", campusId, periodId, courseId: course[code], capacity: capacity ?? "" })).id;
      await addMeetingRule(o, { sectionId: sec[key], weekday, startTime: start, endTime: end });
    };
    await section("cs200", "CS200", 1, "09:00", "10:30");
    await section("engA", "ENG101", 2, "09:00", "10:30");
    await section("engB", "ENG101", 3, "09:00", "10:30");
    await section("math", "MATH101", 1, "10:00", "11:30"); // overlaps CS200 on Monday
    await section("art", "ART101", 4, "13:00", "14:00", 1); // one seat
    await section("cs100", "CS100", 5, "09:00", "10:30");
    for (const k of ["s1", "s2", "s3"]) {
      const email = `${k}.reg@example.test`;
      person[k] = (await createStudent(o, { studentNumber: `R-${k}`, displayName: `Learner ${k}`, campusId, email })).personId;
      user[k] = await makeUser(`Learner ${k}`, email);
      await acceptInvitation(user[k], tokenOf((await createInvitation(o, { email, role: "student", personId: person[k] })).link));
    }
    // A second institution with its own records.
    const owner2 = await makeUser("Other Owner");
    await makeInstitution(owner2, "uni2", "university");
    const o2 = await ctxFor(owner2, "uni2");
    const c2 = (await listCampuses(o2))[0].id;
    const p2 = (await createPeriod(o2, { name: "Other semester", kind: "semester", startDate: addDays(today, -20), endDate: addDays(today, 120) })).id;
    const course2 = (await createCourse(o2, { code: "X1", name: "Other course", credits: 3 }))!.id;
    const sec2 = (await createSection(o2, { name: "Other section", kind: "section", campusId: c2, periodId: p2, courseId: course2 })).id;
    const s2 = (await createStudent(o2, { studentNumber: "O-1", displayName: "Other learner", campusId: c2 })).personId;
    other = { sectionId: sec2, courseId: course2, periodId: p2, personId: s2 };
  });

  it("rejects prerequisite cycles, including longer chains", async () => {
    await addPrerequisite(o, { courseId: course.CS200, requiresCourseId: course.CS100, minPercent: 60 });
    await expectCode(addPrerequisite(o, { courseId: course.CS100, requiresCourseId: course.CS200 }), "conflict");
    await expectCode(addPrerequisite(o, { courseId: course.CS100, requiresCourseId: course.CS100 }), "validation");
    // ENG101 → MATH101 → ART101 → ENG101 would close a loop.
    const a = await addPrerequisite(o, { courseId: course.ENG101, requiresCourseId: course.MATH101 });
    const b = await addPrerequisite(o, { courseId: course.MATH101, requiresCourseId: course.ART101 });
    await expectCode(addPrerequisite(o, { courseId: course.ART101, requiresCourseId: course.ENG101 }), "conflict");
    await expectCode(addPrerequisite(o, { courseId: course.CS200, requiresCourseId: course.CS100 }), "conflict"); // duplicate
    await removePrerequisite(o, a.id);
    await removePrerequisite(o, b.id);
    // Another institution's course is invisible.
    await expectCode(addPrerequisite(o, { courseId: course.CS200, requiresCourseId: other.courseId }), "not_found");
  });

  it("denies adds when there is no window, before it opens and after the add deadline", async () => {
    const s1 = await stu("s1");
    expect(s1.isStudent).toBe(true);
    let e = await expectCode(addSection(s1, { sectionId: sec.engA, requestKey: "k-closed-1" }), "conflict");
    expect(reasonsOf(e)).toContain("no_window");
    await saveWindow(o, { periodId, opensAt: local(2 * HOUR), addClosesAt: local(48 * HOUR), dropClosesAt: local(72 * HOUR), minCredits: 3, maxCredits: 9 });
    e = await expectCode(addSection(s1, { sectionId: sec.engA, requestKey: "k-closed-2" }), "conflict");
    expect(reasonsOf(e)).toEqual(["add_not_open"]);
    await saveWindow(o, { periodId, opensAt: local(-72 * HOUR), addClosesAt: local(-48 * HOUR), dropClosesAt: local(-24 * HOUR), minCredits: 3, maxCredits: 9 });
    e = await expectCode(addSection(s1, { sectionId: sec.engA, requestKey: "k-closed-3" }), "conflict");
    expect(reasonsOf(e)).toEqual(["add_closed"]);
    // Validation: add deadline must follow the opening time.
    await expectCode(saveWindow(o, { periodId, opensAt: local(0), addClosesAt: local(-HOUR), dropClosesAt: local(HOUR) }), "validation");
    // Now open: yesterday → +14 days (drop +21 days), 3–9 credits.
    await saveWindow(o, { periodId, opensAt: local(-24 * HOUR), addClosesAt: local(14 * 24 * HOUR), dropClosesAt: local(21 * 24 * HOUR), minCredits: 3, maxCredits: 9 });
    const view = await studentOverview(s1);
    expect(view.window?.phase).toBe("open");
    expect(view.window?.max_credits).toBe(9);
    expect(view.sections.length).toBe(6);
  });

  it("enforces prerequisites and the minimum percentage", async () => {
    const s1 = await stu("s1");
    expect(codes(await checkAdd(s1, { sectionId: sec.cs200 }))).toEqual(["prerequisite"]);
    const r = await checkAdd(s1, { sectionId: sec.cs200 });
    expect(r.reasons[0].vars?.course).toBe("CS100 Intro to Programming");
    await result(person.s1, course.CS100, 40, false); // failed: does not count
    expect(codes(await checkAdd(s1, { sectionId: sec.cs200 }))).toEqual(["prerequisite"]);
    await result(person.s1, course.CS100, 55); // passed but under 60 %
    expect(codes(await checkAdd(s1, { sectionId: sec.cs200 }))).toEqual(["prerequisite_min"]);
    await systemQuery("update course_results set status='superseded' where person_id=$1", [person.s1]);
    await result(person.s1, course.CS100, 75);
    expect((await checkAdd(s1, { sectionId: sec.cs200 })).ok).toBe(true);
    const e = await expectCode(addSection(await stu("s2"), { sectionId: sec.cs200, requestKey: "k-prereq-s2" }), "conflict");
    expect(reasonsOf(e)).toEqual(["prerequisite"]);
  });

  it("adds sections and blocks duplicates, clashes and the credit maximum", async () => {
    const s1 = await stu("s1");
    const a = await addSection(s1, { sectionId: sec.engA, requestKey: "k-s1-eng" });
    expect(a.replayed).toBe(false);
    await addSection(s1, { sectionId: sec.cs200, requestKey: "k-s1-cs200" });
    expect(codes(await checkAdd(s1, { sectionId: sec.engB }))).toEqual(["duplicate_course"]);
    expect(codes(await checkAdd(s1, { sectionId: sec.engA }))).toContain("already_registered");
    const m = await checkAdd(s1, { sectionId: sec.math });
    expect(codes(m)).toEqual(["clash", "over_max"]);
    const clash = m.reasons.find((x) => x.code === "clash")!;
    expect(clash.vars).toMatchObject({ section: "CS200", weekday: 1, time: "09:00" });
    expect(m.reasons.find((x) => x.code === "over_max")!.vars).toMatchObject({ max: "9", total: "10" });
    await expectCode(addSection(s1, { sectionId: sec.math, requestKey: "k-s1-math" }), "conflict");
    const view = await studentOverview(s1);
    expect(view.credits).toBe(6);
    expect(view.mine.map((x) => x.section_id).sort()).toEqual([sec.cs200, sec.engA].sort());
    const enr = await systemQuery<{ start_date: string; created_by: string }>("select start_date from enrollments where id=$1", [a.enrollmentId]);
    expect(enr[0].start_date).toBe(today); // section started before today → starts today
  });

  it("is idempotent per request key", async () => {
    const s2 = await stu("s2");
    const first = await addSection(s2, { sectionId: sec.engA, requestKey: "k-s2-eng-once" });
    const again = await addSection(s2, { sectionId: sec.engA, requestKey: "k-s2-eng-once" });
    expect(again).toEqual({ enrollmentId: first.enrollmentId, replayed: true });
    const ev = await systemQuery<{ n: number }>("select count(*)::int as n from registration_events where request_key='k-s2-eng-once'");
    expect(ev[0].n).toBe(1);
    const en = await systemQuery<{ n: number }>("select count(*)::int as n from enrollments where person_id=$1 and section_id=$2", [person.s2, sec.engA]);
    expect(en[0].n).toBe(1);
    // A key belongs to one learner and one action.
    await expectCode(addSection(await stu("s3"), { sectionId: sec.engA, requestKey: "k-s2-eng-once" }), "conflict");
  });

  it("gives the last seat to exactly one of two concurrent requests", async () => {
    const [s2, s3] = [await stu("s2"), await stu("s3")];
    const results = await Promise.allSettled([
      addSection(s2, { sectionId: sec.art, requestKey: "k-race-s2" }),
      addSection(s3, { sectionId: sec.art, requestKey: "k-race-s3" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(reasonsOf(failed.reason)).toContain("full");
    const n = await systemQuery<{ n: number }>("select count(*)::int as n from enrollments where section_id=$1 and end_date is null", [sec.art]);
    expect(n[0].n).toBe(1);
  });

  it("drops within the window, but not below the credit minimum", async () => {
    const s1 = await stu("s1");
    const view = await studentOverview(s1);
    const eng = view.mine.find((m) => m.section_id === sec.engA)!;
    const d = await dropSection(s1, { enrollmentId: eng.enrollment_id, requestKey: "k-s1-drop-eng" });
    expect(d.replayed).toBe(false);
    expect((await dropSection(s1, { enrollmentId: eng.enrollment_id, requestKey: "k-s1-drop-eng" })).replayed).toBe(true);
    const row = await systemQuery<{ status: string; end_reason: string; end_date: string }>("select status, end_reason, end_date from enrollments where id=$1", [eng.enrollment_id]);
    expect(row[0]).toMatchObject({ status: "withdrawn", end_reason: "dropped" });
    const ev = await systemQuery<{ action: string }>("select action from registration_events where enrollment_id=$1 order by created_at", [eng.enrollment_id]);
    expect(ev.map((x) => x.action)).toEqual(["add", "drop"]);
    // CS200 alone is 3 credits = the minimum; dropping it would leave 0.
    const cs = view.mine.find((m) => m.section_id === sec.cs200)!;
    const e = await expectCode(dropSection(s1, { enrollmentId: cs.enrollment_id, requestKey: "k-s1-drop-cs" }), "conflict");
    expect(reasonsOf(e)).toEqual(["under_min"]);
    // After dropping, the learner may add the other English section again.
    expect((await checkAdd(s1, { sectionId: sec.engB })).ok).toBe(true);
  });

  it("lets only the learner register themselves", async () => {
    const s1 = await stu("s1");
    await expectCode(checkAdd(s1, { sectionId: sec.engB, personId: person.s2 }), "forbidden");
    await expectCode(overrideAdd(s1, { personId: person.s2, sectionId: sec.engB, reason: "please" }), "forbidden");
    const s2eng = await systemQuery<{ id: string }>("select id from enrollments where person_id=$1 and section_id=$2 and end_date is null", [person.s2, sec.engA]);
    await expectCode(dropSection(s1, { enrollmentId: s2eng[0].id, requestKey: "k-s1-drop-other" }), "not_found");
    // Staff are not learners: they use overrides.
    await expectCode(addSection(o, { sectionId: sec.engB, requestKey: "k-owner-add" }), "forbidden");
  });

  it("staff overrides need registration.manage and a reason, and are recorded", async () => {
    await expectCode(overrideAdd(o, { personId: person.s1, sectionId: sec.math, reason: "  " }), "validation");
    const r = await overrideAdd(o, { personId: person.s1, sectionId: sec.math, reason: "Approved by the dean" });
    expect(r.overridden.map((x) => x.code).sort()).toEqual(["clash"]);
    const ev = await systemQuery<{ action: string; reason: string }>("select action, reason from registration_events where enrollment_id=$1", [r.enrollmentId]);
    expect(ev[0]).toEqual({ action: "override_add", reason: "Approved by the dean" });
    const audit = await systemQuery<{ n: number }>("select count(*)::int as n from audit_events where action='registration.override_add' and target_id=$1", [sec.math]);
    expect(audit[0].n).toBe(1);
    await expectCode(overrideDrop(o, { enrollmentId: r.enrollmentId, reason: "" }), "validation");
    await overrideDrop(o, { enrollmentId: r.enrollmentId, reason: "Timetable change" });
    // Staff preview for a learner skips the window but shows the other checks.
    expect(codes(await checkAdd(o, { sectionId: sec.cs200, personId: person.s3 }))).toEqual(["prerequisite"]);
    const roster = await windowRoster(o, (await systemQuery<{ id: string }>("select id from registration_windows where period_id=$1", [periodId]))[0].id);
    expect(roster.sections.find((s) => s.id === sec.cs200)!.students.map((s) => s.person_id)).toEqual([person.s1]);
    expect(roster.events.some((e) => e.action === "override_drop")).toBe(true);
    // A teacher (no registration.manage) cannot override.
    const teacher = await makeUser("Teacher Reg", "teacher.reg@example.test");
    await acceptInvitation(teacher, tokenOf((await createInvitation(o, { email: "teacher.reg@example.test", role: "teacher" })).link));
    await expectCode(overrideAdd(await ctxFor(teacher, "uni"), { personId: person.s1, sectionId: sec.math, reason: "x" }), "forbidden");
    await expectCode(saveWindow(await ctxFor(teacher, "uni"), { periodId, opensAt: local(0), addClosesAt: local(HOUR), dropClosesAt: local(HOUR) }), "forbidden");
  });

  it("denies another institution's records", async () => {
    const s1 = await stu("s1");
    await expectCode(addSection(s1, { sectionId: other.sectionId, requestKey: "k-x-inst" }), "not_found");
    await expectCode(checkAdd(s1, { sectionId: other.sectionId }), "not_found");
    await expectCode(overrideAdd(o, { personId: other.personId, sectionId: sec.engB, reason: "x" }), "not_found");
    await expectCode(overrideAdd(o, { personId: person.s1, sectionId: other.sectionId, reason: "x" }), "not_found");
    await expectCode(saveWindow(o, { periodId: other.periodId, opensAt: local(0), addClosesAt: local(HOUR), dropClosesAt: local(HOUR) }), "not_found");
    const w2 = await systemQuery<{ id: string }>(
      `insert into registration_windows (institution_id, period_id, opens_at, add_closes_at, drop_closes_at)
       select institution_id, id, now() - interval '1 day', now() + interval '1 day', now() + interval '2 days' from academic_periods where id=$1 returning id`,
      [other.periodId],
    );
    await expectCode(windowRoster(o, w2[0].id), "not_found");
  });

  it("blocks drops after the drop deadline", async () => {
    await saveWindow(o, { periodId, opensAt: local(-72 * HOUR), addClosesAt: local(-48 * HOUR), dropClosesAt: local(-24 * HOUR), minCredits: null, maxCredits: 9 });
    const s2 = await stu("s2");
    const view = await studentOverview(s2);
    expect(view.window?.phase).toBe("closed");
    const e = await expectCode(dropSection(s2, { enrollmentId: view.mine[0].enrollment_id, requestKey: "k-s2-late-drop" }), "conflict");
    expect(reasonsOf(e)).toEqual(["drop_closed"]);
  });

  it("is unavailable when the module is off", async () => {
    await systemQuery(`update institutions set modules = modules || '{"registration": false}'::jsonb where slug='uni'`);
    const s1 = await stu("s1");
    await expectCode(studentOverview(s1), "forbidden");
    await expectCode(addSection(s1, { sectionId: sec.engB, requestKey: "k-module-off" }), "forbidden");
    const o2 = await ctxFor((await systemQuery<UserRow>("select * from users where id=$1", [o.user.id]))[0], "uni");
    await expectCode(overrideAdd(o2, { personId: person.s1, sectionId: sec.engB, reason: "x" }), "forbidden");
    await expectCode(addPrerequisite(o2, { courseId: course.ART101, requiresCourseId: course.CS100 }), "forbidden");
    await systemQuery(`update institutions set modules = modules || '{"registration": true}'::jsonb where slug='uni'`);
  });
});

describe("demo seed for registration and competencies", () => {
  beforeAll(freshDb);

  it("adds an open window, addable sections, a prerequisite and a competency framework", async () => {
    const { seedDemo } = await import("@/server/dev/seed");
    const { seedRegistration } = await import("@/server/dev/seed-registration");
    const { systemTx } = await import("@/server/db");
    const today = todayInTz(TZ);
    await seedDemo({ today });
    const inst = await systemQuery<{ slug: string; id: string }>("select slug, id from institutions where slug in ('mekong-demo','riverside-demo')");
    const id = (s: string) => inst.find((i) => i.slug === s)!.id;
    const ids = { today, mekongInstitutionId: id("mekong-demo"), riversideInstitutionId: id("riverside-demo") };
    await systemTx((tx) => seedRegistration(tx, ids));
    await systemTx((tx) => seedRegistration(tx, ids)); // idempotent
    const [rotha] = await systemQuery<UserRow>("select * from users where email='mekong.student@demo.tamdan.test'");
    const view = await studentOverview(await ctxFor(rotha, "mekong-demo"));
    expect(view.window?.phase).toBe("open");
    expect(view.window?.max_credits).toBe(18);
    expect(view.credits).toBe(6);
    const byCode = Object.fromEntries(view.sections.map((s) => [s.course_code + (s.name.endsWith("B") ? "B" : ""), s]));
    expect(byCode.IT101.reasons).toEqual([]);
    expect(byCode.KH101.reasons).toEqual([]);
    expect(byCode.ENG201.reasons.map((r) => r.code)).toEqual(["prerequisite"]);
    const comps = await systemQuery<{ n: number }>("select count(*)::int as n from competencies where institution_id=$1", [ids.riversideInstitutionId]);
    expect(comps[0].n).toBe(5);
    const judgements = await systemQuery<{ n: number }>("select count(*)::int as n from competency_assessments where institution_id=$1", [ids.riversideInstitutionId]);
    expect(judgements[0].n).toBe(7);
  });
});
