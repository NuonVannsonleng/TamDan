// Spec 5F / 7 / 9: printable reports and permission-checked CSV exports. Exports match the active
// filters, omit unauthorised fields and rows, and neutralise spreadsheet formulas.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import type { UserRow } from "@/server/services/accounts";
import type { WorkspaceCtx } from "@/server/access/context";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, assignTeacher, addMeetingRule } from "@/server/services/academics";
import { createStudent, enroll } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses, addCampus } from "@/server/services/campuses";
import { sessionsOn, getRegister, submitRegister } from "@/server/services/attendance";
import { classList, classListCsv, attendanceReport, attendanceReportCsv, CLASS_LIST_COLUMNS } from "@/server/services/reports";
import { isoWeekday } from "@/lib/dates";
import { systemQuery } from "@/server/db";

const TODAY = "2026-12-21";

describe("reports and exports", () => {
  let o: WorkspaceCtx, teacher: WorkspaceCtx;
  let sec7A: string, sec7B: string, campus1: string, campus2: string;
  let teacherUser: UserRow;

  beforeAll(async () => {
    await freshDb();
    const owner = await makeUser("Owner Rep");
    await makeInstitution(owner, "rep", "school", "=Evil School");
    o = await ctxFor(owner, "rep", TODAY);
    campus1 = (await listCampuses(o))[0].id;
    await addCampus(o, "North campus");
    campus2 = (await listCampuses(o)).find((c) => c.name === "North campus")!.id;
    sec7A = (await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus1 })).id;
    sec7B = (await createSection(o, { name: "Grade 7B", kind: "homeroom", campusId: campus1 })).id;
    await addMeetingRule(o, { sectionId: sec7A, weekday: isoWeekday(TODAY), startTime: "07:30", endTime: "08:00" });
    const emp = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher Mey", jobTitle: "Teacher", isEducator: true, campusIds: [campus1], email: "mey@example.test" });
    await assignTeacher(o, { sectionId: sec7A, personId: emp.personId, startDate: "2026-09-01" });
    const learners = [
      { studentNumber: "S-001", displayName: "=HYPERLINK(\"http://x\",\"click\")", phone: "+855 12 345 678" },
      { studentNumber: "S-002", displayName: "សុខា ចាន់", localName: "សុខា ចាន់", latinName: "Sokha Chan" },
      { studentNumber: "S-003", displayName: "Dara Kim", birthDate: "2012-05-04", emergencyContactName: "Mother Kim", emergencyContactPhone: "012 000 111" },
    ];
    for (const l of learners) {
      const s = await createStudent(o, { ...l, campusId: campus1 });
      await enroll(o, { personId: s.personId, sectionId: sec7A, startDate: "2026-09-01" });
    }
    const other = await createStudent(o, { studentNumber: "S-100", displayName: "Other Class", campusId: campus1 });
    await enroll(o, { personId: other.personId, sectionId: sec7B, startDate: "2026-09-01" });
    teacherUser = await makeUser("Teacher Mey", "mey@example.test");
    const inv = await createInvitation(o, { email: "mey@example.test", role: "teacher", personId: emp.personId });
    await acceptInvitation(teacherUser, tokenOf(inv.link));
    teacher = await ctxFor(teacherUser, "rep", TODAY);
    const [session] = await sessionsOn(teacher, TODAY, { mine: true });
    const reg = await getRegister(teacher, session.id);
    const statuses = ["present", "late", "excused"];
    await submitRegister(teacher, {
      sessionId: session.id,
      baseVersion: 0,
      submitKey: "rep-submit-1",
      marks: reg.entries.map((e, i) => ({ personId: e.person_id, status: statuses[i] })),
    });
  });

  it("class list excludes sensitive fields by default and includes them only on request with permission", async () => {
    const plain = await classList(o, sec7A);
    expect(plain.columns).toEqual([...CLASS_LIST_COLUMNS]);
    expect(plain.rows).toHaveLength(3);
    const full = await classList(o, sec7A, { includeSensitive: true });
    expect(full.columns).toContain("phone");
    expect(full.meta.filters.sensitive).toBe("yes");
  });

  it("a teacher can print their own class list, never sensitive fields, and cannot export", async () => {
    const own = await classList(teacher, sec7A, { includeSensitive: true });
    expect(own.columns).toEqual([...CLASS_LIST_COLUMNS]);
    await expectCode(classList(teacher, sec7B), "not_found");
    await expectCode(classListCsv(teacher, sec7A), "forbidden");
  });

  it("class list CSV matches the filters, keeps Khmer, and neutralises formulas", async () => {
    const { csv, filename } = await classListCsv(o, sec7A, { date: TODAY });
    expect(filename).toBe(`class-list-grade-7a-${TODAY}.csv`);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.match(/\uFEFF/g)).toHaveLength(1);
    expect(csv).toContain("institution,'=Evil School");
    expect(csv).toContain(`filter_date,${TODAY}`);
    expect(csv).toContain("filter_sensitive,no");
    expect(csv).toContain("សុខា ចាន់");
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click"")"`);
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(csv).not.toContain("+855");
    expect(csv).not.toContain("Other Class");
    const sensitive = await classListCsv(o, sec7A, { includeSensitive: true });
    expect(sensitive.csv).toContain("'+855 12 345 678");
    expect(sensitive.csv).toContain("Mother Kim");
    expect(sensitive.csv).toContain(",2012-05-04,");
    expect(sensitive.csv).not.toContain("T00:00:00");
    const [ev] = await systemQuery<{ details: Record<string, unknown> }>(
      "select details from audit_events where action='export.class_list' order by created_at desc limit 1",
    );
    expect(ev.details).toMatchObject({ rows: 3, sensitive: true });
  });

  it("export access is checked at the time of export: role, class and campus", async () => {
    // A registrar scoped to another campus cannot export this class.
    const reg = await makeUser("Registrar North", "reg@example.test");
    const inv = await createInvitation(o, { email: "reg@example.test", role: "registrar", campusId: campus2 });
    await acceptInvitation(reg, tokenOf(inv.link));
    const r = await ctxFor(reg, "rep", TODAY);
    await expectCode(classListCsv(r, sec7A), "not_found");
    // Another institution cannot see it at all.
    const other = await makeUser("Other Owner");
    await makeInstitution(other, "rep-other");
    const oo = await ctxFor(other, "rep-other", TODAY);
    await expectCode(classListCsv(oo, sec7A), "not_found");
    await expectCode(attendanceReport(oo, { from: TODAY, to: TODAY, sectionId: sec7A }).then((x) => {
      if (x.rows.length) throw new Error("leak");
      throw Object.assign(new Error("empty"), { code: "empty" });
    }), "empty");
  });

  it("attendance report: per section, formula counts, filters and metadata", async () => {
    const r = await attendanceReport(o, { from: TODAY, to: TODAY });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ section_name: "Grade 7A", registers: 1, present: 1, late: 1, absent: 0, excused: 1, attended: 2, eligible: 2, rate: "100%" });
    expect(r.totals.daily.attended).toBe(2);
    expect(r.totals.sessions.eligible).toBe(0);
    expect(r.meta.timezone).toBe("Asia/Phnom_Penh");
    expect(r.meta.filters).toMatchObject({ from: TODAY, to: TODAY, campus: "all" });
    const b = await attendanceReport(o, { from: TODAY, to: TODAY, sectionId: sec7B });
    expect(b.rows).toHaveLength(0);
    expect(b.meta.filters.section).toBe("Grade 7B");
    const north = await attendanceReport(o, { from: TODAY, to: TODAY, campusId: campus2 });
    expect(north.rows).toHaveLength(0);
    expect(north.meta.filters.campus).toBe("North campus");
  });

  it("attendance CSV matches the active filters", async () => {
    const { csv, filename } = await attendanceReportCsv(o, { from: "2026-12-01", to: TODAY, campusId: campus1 });
    expect(filename).toBe(`attendance-2026-12-01-to-${TODAY}.csv`);
    expect(csv).toContain("filter_from,2026-12-01");
    expect(csv).toContain(`filter_to,${TODAY}`);
    expect(csv).toMatch(/filter_campus,.+/);
    expect(csv).toContain("campus_name,section_name,kind,registers,present,late,absent,excused,attended,eligible,rate");
    expect(csv).toMatch(/Grade 7A,homeroom,1,1,1,0,1,2,2,100%/);
    await expectCode(attendanceReportCsv(teacher, { from: TODAY, to: TODAY }), "forbidden");
  });

  it("rejects malformed filters instead of failing in SQL", async () => {
    await expectCode(attendanceReport(o, { from: "2026-13-40", to: TODAY }), "validation");
    await expectCode(attendanceReport(o, { from: TODAY, to: "2026-12-01" }), "validation");
    await expectCode(attendanceReport(o, { from: TODAY, to: TODAY, campusId: "not-a-uuid" }), "validation");
    await expectCode(classList(o, sec7A, { date: "21/12/2026" }), "validation");
    await expectCode(classList(o, "x';drop"), "validation");
  });
});
