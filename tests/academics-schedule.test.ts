import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, expectCode, tokenOf } from "./helpers";
import {
  addHoliday,
  addMeetingRule,
  addOneOffSession,
  addWeeklyMeetings,
  assignTeacher,
  endTeachingAssignment,
  createCourse,
  createPeriod,
  createRoom,
  createSectionWithSchedule,
  listMeetingRules,
  listPeriods,
  listScheduleManagers,
  listSections,
  listSessions,
  removeHoliday,
  closePeriod,
} from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { createEmployee } from "@/server/services/employees";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { setupChecklist, markSetupStep, updateInstitutionSettings } from "@/server/services/institutions";
import { systemQuery } from "@/server/db";
import { LABEL_KEYS } from "@/lib/templates";

const TODAY = "2026-12-21"; // a Monday

describe("academics: setup step 4 and scheduling", () => {
  beforeAll(freshDb);

  it("school: creates a homeroom with every working day and a new educator in one transaction", async () => {
    const owner = await makeUser("Owner School");
    await makeInstitution(owner, "acad-school", "school");
    const o = await ctxFor(owner, "acad-school", TODAY);
    const [campus] = await listCampuses(o);
    await createPeriod(o, { name: "2026–2027", kind: "year", startDate: "2026-09-01", endDate: "2027-07-31", termCount: 3, subKind: "term", subLabel: "Trimester" });
    const periods = await listPeriods(o);
    expect(periods.filter((p) => p.parent_id).map((p) => p.name).sort()).toEqual(["Trimester 1", "Trimester 2", "Trimester 3"]);
    // A term outside its year is refused on the date that is wrong.
    const year = periods.find((p) => !p.parent_id)!;
    const outside = (startDate: string, endDate: string) =>
      expectCode(createPeriod(o, { name: "Late", kind: "term", parentId: year.id, startDate, endDate }), "validation");
    expect(await outside("2026-08-01", "2026-10-01")).toMatchObject({ fields: { startDate: "academics.error.outsideParent" } });
    expect(await outside("2027-05-01", "2027-08-31")).toMatchObject({ fields: { endDate: "academics.error.outsideParent" } });

    // Setup mode requires a meeting time.
    await expectCode(createSectionWithSchedule(o, { name: "Grade 7A", kind: "homeroom", campusId: campus.id, requireMeeting: true, weekdays: [] }), "validation");

    const r = await createSectionWithSchedule(o, {
      name: "Grade 7A",
      kind: "homeroom",
      campusId: campus.id,
      periodId: periods.find((p) => !p.parent_id)!.id,
      weekdays: [1, 2, 3, 4, 5],
      startTime: "07:30",
      endTime: "11:30",
      requireMeeting: true,
      teacherMode: "new",
      newTeacherName: "Teacher Sokha",
      newTeacherNumber: "E-001",
    });
    const rules = await listMeetingRules(o, r.id);
    expect(rules.map((x) => x.weekday)).toEqual([1, 2, 3, 4, 5]);
    const [sec] = await listSections(o);
    expect(sec.teachers.map((x) => x.name)).toEqual(["Teacher Sokha"]);
    const sessions = await listSessions(o, { from: TODAY, to: TODAY, sectionIds: [r.id] });
    expect(sessions).toHaveLength(1);
    const check = await setupChecklist(o);
    expect(check.classes && check.educator && check.calendar).toBe(true);

    // A duplicate employee ID refuses the whole save: no second section is left behind.
    await expectCode(
      createSectionWithSchedule(o, { name: "Grade 7B", kind: "homeroom", campusId: campus.id, weekdays: [1], startTime: "13:00", endTime: "14:00", teacherMode: "new", newTeacherName: "X", newTeacherNumber: "E-001" }),
      "validation",
    );
    expect((await listSections(o)).map((s) => s.name)).toEqual(["Grade 7A"]);

    // Same educator at an overlapping time → conflict with clashes, nothing saved; force saves.
    const input = { name: "Grade 7B", kind: "homeroom", campusId: campus.id, weekdays: [1], startTime: "08:00", endTime: "09:00", teacherMode: "existing", teacherPersonId: r.teacherPersonId };
    const e = (await expectCode(createSectionWithSchedule(o, input), "conflict")) as { messageKey: string; data: { clashes: { kind: string; sectionName: string }[] } };
    expect(e.messageKey).toBe("academics.error.overlap");
    expect(e.data.clashes.some((c) => c.kind === "teacher" && c.sectionName === "Grade 7A")).toBe(true);
    expect(await listSections(o)).toHaveLength(1);
    await createSectionWithSchedule(o, { ...input, force: "true" });
    expect(await listSections(o)).toHaveLength(2);

    // The same section cannot meet twice at overlapping times on one day.
    await expectCode(addMeetingRule(o, { sectionId: r.id, weekday: 1, startTime: "09:00", endTime: "10:00" }), "conflict");

    // Who can assign classes (for a teacher's empty timetable).
    expect((await listScheduleManagers(o)).map((m) => m.role)).toContain("owner");
  });

  it("university: room overlaps only count within overlapping semesters; one-off sessions check the educator", async () => {
    const owner = await makeUser("Registrar Owner");
    await makeInstitution(owner, "acad-uni", "university");
    const o = await ctxFor(owner, "acad-uni", TODAY);
    const [campus] = await listCampuses(o);
    await createPeriod(o, { name: "2026–2027", kind: "year", startDate: "2026-09-01", endDate: "2027-07-31", termCount: 2, subKind: "semester" });
    const sems = (await listPeriods(o)).filter((p) => p.kind === "semester").sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
    const room = (await createRoom(o, { name: "Hall A", campusId: campus.id, capacity: "80" }))!;
    const course = (await createCourse(o, { name: "English 101", code: "ENG101", credits: "3" }))!;
    const a = await createSectionWithSchedule(o, { name: "ENG101-A", kind: "section", campusId: campus.id, periodId: sems[0].id, courseId: course.id, roomId: room.id, weekdays: [1, 3], startTime: "09:00", endTime: "10:30" });
    // Same room and time in the other semester: not a clash.
    await createSectionWithSchedule(o, { name: "ENG101-S2", kind: "section", campusId: campus.id, periodId: sems[1].id, courseId: course.id, roomId: room.id, weekdays: [1], startTime: "09:00", endTime: "10:30" });
    // Same semester: a room clash, listed in error.data.clashes.
    const e = (await expectCode(
      createSectionWithSchedule(o, { name: "ENG101-B", kind: "section", campusId: campus.id, periodId: sems[0].id, courseId: course.id, roomId: room.id, weekdays: [1], startTime: "10:00", endTime: "11:00" }),
      "conflict",
    )) as { data: { clashes: { kind: string; sectionName: string }[] } };
    expect(e.data.clashes).toEqual([expect.objectContaining({ kind: "room", sectionName: "ENG101-A" })]);
    // Inline course creation and credits.
    const b = await createSectionWithSchedule(o, { name: "MATH-A", kind: "section", campusId: campus.id, periodId: sems[0].id, newCourseName: "Calculus", newCourseCode: "MAT110", newCourseCredits: "4" });
    const mb = (await listSections(o)).find((s) => s.id === b.id)!;
    expect([mb.course_code, Number(mb.credits)]).toEqual(["MAT110", 4]);

    // Weekly meetings for several days at once are all-or-nothing.
    await expectCode(addWeeklyMeetings(o, { sectionId: b.id, weekdays: [2, 3], startTime: "09:30", endTime: "10:00", roomId: room.id }), "conflict");
    expect(await listMeetingRules(o, b.id)).toHaveLength(0);
    await addWeeklyMeetings(o, { sectionId: b.id, weekdays: [2, 4], startTime: "13:00", endTime: "14:00" });
    expect((await listMeetingRules(o, b.id)).map((r) => r.weekday)).toEqual([2, 4]);

    // One-off session: the lecturer of A also teaches B → overlap with A's Monday session.
    const lect = await createEmployee(o, { employeeNumber: "L-1", displayName: "Dr Lim", jobTitle: "Lecturer", isEducator: true, campusIds: [campus.id] });
    await createSectionWithSchedule(o, { name: "ENG101-C", kind: "section", campusId: campus.id, periodId: sems[0].id, courseId: course.id, teacherMode: "existing", teacherPersonId: lect.personId });
    const { assignTeacher } = await import("@/server/services/academics");
    await assignTeacher(o, { sectionId: a.id, personId: lect.personId, startDate: "2026-09-01" });
    const c = (await listSections(o)).find((s) => s.name === "ENG101-C")!;
    await expectCode(addOneOffSession(o, { sectionId: c.id, date: TODAY, startTime: "09:30", endTime: "10:00" }), "conflict");
    await addOneOffSession(o, { sectionId: c.id, date: TODAY, startTime: "09:30", endTime: "10:00", force: "true" });
  });

  it("holidays cancel generated sessions and removing one restores them; closing a period keeps history", async () => {
    const owner = await makeUser("Owner Hol");
    await makeInstitution(owner, "acad-hol", "language");
    const o = await ctxFor(owner, "acad-hol", TODAY);
    const [campus] = await listCampuses(o);
    await createPeriod(o, { name: "Intake Jan", kind: "intake", startDate: "2026-12-01", endDate: "2027-02-28" });
    const [intake] = await listPeriods(o);
    const g = await createSectionWithSchedule(o, { name: "B1 Evening", kind: "group", campusId: campus.id, periodId: intake.id, weekdays: [1], startTime: "18:00", endTime: "19:30" });
    const next = "2026-12-28";
    expect((await listSessions(o, { from: next, to: next, sectionIds: [g.id] }))[0].status).toBe("scheduled");
    const h = await addHoliday(o, { date: next, name: "Year-end break" });
    expect(h.cancelled).toBe(1);
    const after = await listSessions(o, { from: next, to: next, sectionIds: [g.id] });
    expect([after[0].status, after[0].cancel_reason]).toEqual(["cancelled", "Year-end break"]);
    await removeHoliday(o, h.id);
    expect((await listSessions(o, { from: next, to: next, sectionIds: [g.id] }))[0].status).toBe("scheduled");

    const trainer = await createEmployee(o, { employeeNumber: "E-CLOSE", displayName: "Leaving Trainer", jobTitle: "Trainer", isEducator: true });
    const { id: assignment } = await assignTeacher(o, { sectionId: g.id, personId: trainer.personId, startDate: "2026-12-01" });

    await closePeriod(o, intake.id);
    expect((await listPeriods(o))[0].status).toBe("closed");
    // Closing plans the teacher's last day. They can still be taken off the class before it.
    const lastDay = async () => (await systemQuery<{ d: string }>("select end_date as d from teaching_assignments where id=$1", [assignment]))[0].d;
    expect(await lastDay()).toBe("2027-02-28");
    await endTeachingAssignment(o, assignment);
    expect(await lastDay()).toBe("2026-12-20");
    await expectCode(endTeachingAssignment(o, assignment), "not_found");
    const [{ n }] = await systemQuery<{ n: number }>("select count(*)::int as n from sections where id=$1", [g.id]);
    expect(n).toBe(1);
  });

  it("setup progress is saved per step and survives a fresh request (resume)", async () => {
    const owner = await makeUser("Owner Resume");
    await makeInstitution(owner, "acad-resume", "vocational");
    let o = await ctxFor(owner, "acad-resume", TODAY);
    expect(await setupChecklist(o)).toMatchObject({ details: true, structure: false, calendar: false, classes: false });
    // The wizard sends every label key (empty = template default), as saveStructureAction does.
    await updateInstitutionSettings(o, { labels: Object.fromEntries(LABEL_KEYS.map((k) => [k, k === "section" ? "Batch" : ""])), workingDays: [1, 2, 3, 4, 5, 6] });
    await markSetupStep(o, "structure");
    await createPeriod(o, { name: "Intake Jan 2027", kind: "intake", startDate: "2027-01-01", endDate: "2027-06-30" });
    await markSetupStep(o, "calendar");
    // A new request rebuilds the context from the database: progress and labels are still there.
    o = await ctxFor(owner, "acad-resume", TODAY);
    expect(await setupChecklist(o)).toMatchObject({ structure: true, calendar: true, classes: false });
    expect(o.institution.labels.section).toBe("Batch");
    expect(o.institution.working_days).toEqual([1, 2, 3, 4, 5, 6]);
    // Overlapping intakes are allowed.
    await createPeriod(o, { name: "Intake Mar 2027", kind: "intake", startDate: "2027-03-01", endDate: "2027-08-31" });
    expect((await listPeriods(o)).filter((p) => p.kind === "intake")).toHaveLength(2);
  });

  it("a teacher sees only assigned sections", async () => {
    const owner = await makeUser("Owner Vis");
    await makeInstitution(owner, "acad-vis", "school");
    const o = await ctxFor(owner, "acad-vis", TODAY);
    const [campus] = await listCampuses(o);
    const emp = await createEmployee(o, { employeeNumber: "T-1", displayName: "Teacher Dara", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "dara@example.test" });
    await createSectionWithSchedule(o, { name: "Grade 8A", kind: "homeroom", campusId: campus.id, weekdays: [1], startTime: "07:30", endTime: "08:00", teacherMode: "existing", teacherPersonId: emp.personId });
    await createSectionWithSchedule(o, { name: "Grade 8B", kind: "homeroom", campusId: campus.id, weekdays: [1], startTime: "07:30", endTime: "08:00" });
    const teacher = await makeUser("Teacher Dara", "dara@example.test");
    const inv = await createInvitation(o, { email: "dara@example.test", role: "teacher", personId: emp.personId });
    await acceptInvitation(teacher, tokenOf(inv.link));
    const tc = await ctxFor(teacher, "acad-vis", TODAY);
    expect((await listSections(tc)).map((s) => s.name)).toEqual(["Grade 8A"]);
    expect((await listSessions(tc, { from: TODAY, to: TODAY, mine: true })).map((s) => s.section_name)).toEqual(["Grade 8A"]);
    await expectCode(createSectionWithSchedule(tc, { name: "X", kind: "homeroom", campusId: campus.id }), "forbidden");
  });
});
