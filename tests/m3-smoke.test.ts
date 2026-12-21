import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, addMeetingRule, assignTeacher, createPeriod } from "@/server/services/academics";
import { createStudent, enroll, transferEnrollment } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { sessionsOn, getRegister, submitRegister, saveDraft, correctEntry, computeRate, formatRate } from "@/server/services/attendance";
import { directorDashboard } from "@/server/services/dashboard";
import { listCampuses } from "@/server/services/campuses";
import { isoWeekday, addDays } from "@/lib/dates";

const TODAY = "2026-12-21"; // a Monday

describe("attendance smoke", () => {
  beforeAll(freshDb);
  it("rate formula matches the spec table", () => {
    const marks = [...Array(16).fill("present"), "late", "late", "absent", "excused"];
    const r = computeRate(marks);
    expect([r.attended, r.eligible, formatRate(r)]).toEqual([18, 19, "94.7%"]);
    expect(computeRate(["excused"]).rate).toBeNull();
  });

  it("20-learner homeroom: submit, dashboard 94.7%, correct → 100%, second class pending, retry idempotent, conflict surfaced", async () => {
    const owner = await makeUser("Owner");
    await makeInstitution(owner, "smoke");
    const o = await ctxFor(owner, "smoke", TODAY);
    const [campus] = await listCampuses(o);
    await createPeriod(o, { name: "2026–2027", kind: "year", startDate: "2026-09-01", endDate: "2027-07-31" });
    const sec = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus.id });
    const sec2 = await createSection(o, { name: "Grade 7B", kind: "homeroom", campusId: campus.id });
    await addMeetingRule(o, { sectionId: sec.id, weekday: isoWeekday(TODAY), startTime: "07:30", endTime: "08:00" });
    await addMeetingRule(o, { sectionId: sec2.id, weekday: isoWeekday(TODAY), startTime: "07:30", endTime: "08:00" });
    const emp = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher Mey", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "mey@example.test" });
    await assignTeacher(o, { sectionId: sec.id, personId: emp.personId, startDate: "2026-09-01" });
    const ids: string[] = [];
    for (let i = 1; i <= 20; i++) {
      const s = await createStudent(o, { studentNumber: `S-${String(i).padStart(3, "0")}`, displayName: `Learner ${i}`, campusId: campus.id });
      await enroll(o, { personId: s.personId, sectionId: sec.id, startDate: "2026-09-01" });
      ids.push(s.personId);
    }
    const teacher = await makeUser("Teacher Mey", "mey@example.test");
    const inv = await createInvitation(o, { email: "mey@example.test", role: "teacher", personId: emp.personId });
    await acceptInvitation(teacher, tokenOf(inv.link));
    const t = await ctxFor(teacher, "smoke", TODAY);
    const today = await sessionsOn(t, TODAY, { mine: true });
    expect(today.map((s) => s.section_name)).toEqual(["Grade 7A"]);
    const reg = await getRegister(t, today[0].id);
    expect(reg.entries).toHaveLength(20);
    expect(reg.entries.every((e) => e.status === null)).toBe(true);
    const marks = ids.map((p, i) => ({ personId: p, status: i < 16 ? "present" : i < 18 ? "late" : i === 18 ? "absent" : "excused" }));
    // Incomplete submission is refused.
    await expectCode(submitRegister(t, { sessionId: today[0].id, baseVersion: 0, submitKey: "k-incomplete", marks: marks.slice(0, 19) }), "validation");
    // Second device saves a draft first → first device's submit hits a conflict, not a silent overwrite.
    await saveDraft(t, { sessionId: today[0].id, baseVersion: 0, marks: marks.map((m) => ({ ...m, status: "present" })) });
    const c = await expectCode(submitRegister(t, { sessionId: today[0].id, baseVersion: 0, submitKey: "submit-key-1", marks }), "conflict");
    expect((c as { messageKey: string }).messageKey).toBe("attendance.error.concurrentEdit");
    const r1 = await submitRegister(t, { sessionId: today[0].id, baseVersion: 1, submitKey: "submit-key-1", marks });
    // Lost response → retry with the same key returns the same submission.
    const r2 = await submitRegister(t, { sessionId: today[0].id, baseVersion: 1, submitKey: "submit-key-1", marks });
    expect(r2.replay).toBe(true);
    expect(r2.version).toBe(r1.version);
    const dash = await directorDashboard(o, TODAY);
    expect([dash.attendance.all.attended, dash.attendance.all.eligible, formatRate(dash.attendance.all)]).toEqual([18, 19, "94.7%"]);
    expect(dash.today.submitted).toBe(1);
    expect(dash.today.missing.map((m) => m.section_name)).toEqual(["Grade 7B"]);
    expect(dash.activeStudents).toBe(20);
    const view = await getRegister(o, today[0].id);
    const absent = view.entries.find((e) => e.status === "absent")!;
    await expectCode(correctEntry(o, { entryId: absent.entry_id, newStatus: "present", reason: "" }), "validation");
    await correctEntry(o, { entryId: absent.entry_id, newStatus: "present", reason: "Arrived with a note from the office" });
    const after = await getRegister(o, today[0].id);
    expect(formatRate(after.summary)).toBe("100%");
    expect(after.corrections).toHaveLength(1);
    expect(after.entries.find((e) => e.person_id === absent.person_id)!.original_status).toBe("absent");
  });

  it("transfer keeps earlier attendance on the original section and changes future rosters", async () => {
    const owner = await makeUser("Registrar");
    await makeInstitution(owner, "uni", "university");
    const o = await ctxFor(owner, "uni", TODAY);
    const [campus] = await listCampuses(o);
    const a = await createSection(o, { name: "English 101 A", kind: "section", campusId: campus.id });
    const b = await createSection(o, { name: "English 101 B", kind: "section", campusId: campus.id });
    const s = await createStudent(o, { studentNumber: "U-1", displayName: "Student One", campusId: campus.id });
    const e = await enroll(o, { personId: s.personId, sectionId: a.id, startDate: "2026-09-01" });
    await transferEnrollment(o, { enrollmentId: e.id, toSectionId: b.id, effectiveDate: addDays(TODAY, 1) });
    const { sectionRoster } = await import("@/server/services/students");
    expect((await sectionRoster(o, a.id, TODAY)).length).toBe(1);
    expect((await sectionRoster(o, a.id, addDays(TODAY, 1))).length).toBe(0);
    expect((await sectionRoster(o, b.id, addDays(TODAY, 1))).length).toBe(1);
  });
});
