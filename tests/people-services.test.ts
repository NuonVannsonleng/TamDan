// People area service tests: directory search (Khmer, no-filter count), scoped search for
// teachers, guardian links (visibility flags, adult authorisation, candidates), import wizard
// helpers, employee campus scope and invitation status.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, assignTeacher } from "@/server/services/academics";
import {
  addGuardianLink,
  createStudent,
  enroll,
  guardianCandidates,
  listGuardianLinks,
  listStudents,
  searchStudents,
  setStudentAuthorization,
} from "@/server/services/students";
import { createEmployee, employeeInvitations, listEmployees, updateEmployee } from "@/server/services/employees";
import { commitImport, errorListCsv, getImportJob, guessMapping, inspectImport, previewImport } from "@/server/services/imports";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { systemQuery } from "@/server/db";

const TODAY = "2026-12-21";

describe("import columns", () => {
  it("matches headers however they are written", () => {
    for (const h of ["Student Number", "student_number", "studentNumber", "STUDENT-ID"]) expect(guessMapping("students", [h]).studentNumber, h).toBe(h);
    expect(guessMapping("students", ["display_name", "local_name", "birth_date"])).toEqual({ displayName: "display_name", localName: "local_name", birthDate: "birth_date" });
    expect(guessMapping("employees", ["employee_number", "Job_Title"])).toEqual({ employeeNumber: "employee_number", jobTitle: "Job_Title" });
    expect(guessMapping("students", ["Favourite colour"])).toEqual({});
  });
});

describe("people services", () => {
  let o: Awaited<ReturnType<typeof ctxFor>>;
  let campusId: string;
  beforeAll(async () => {
    await freshDb();
    const owner = await makeUser("People Owner");
    await makeInstitution(owner, "people-a");
    o = await ctxFor(owner, "people-a", TODAY);
    campusId = (await listCampuses(o))[0].id;
  });

  it("lists and searches students without filters (count query) and with Khmer text", async () => {
    await createStudent(o, { studentNumber: "S-001", displayName: "Sokha Chan", localName: "ចាន់ សុខា", campusId });
    await createStudent(o, { studentNumber: "S-002", displayName: "Dara Lim", campusId });
    await createStudent(o, { studentNumber: "S_100%", displayName: "Literal Pct", campusId });
    const all = await listStudents(o);
    expect(all.total).toBe(3);
    const km = await listStudents(o, { q: "សុខា" });
    expect(km.rows.map((r) => r.student_number)).toEqual(["S-001"]);
    // % and _ in the search term are literal, not wildcards.
    expect((await listStudents(o, { q: "_100%" })).total).toBe(1);
    expect((await listStudents(o, { q: "%" })).total).toBe(1);
    const sorted = await listStudents(o, { sort: "-number", pageSize: 5 });
    expect(sorted.rows[0].student_number).toBe("S_100%");
    const emp = await listEmployees(o);
    expect(emp.total).toBe(0);
  });

  it("teacher search sees only learners in their own sections", async () => {
    const sec = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId });
    const e = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher Mey", jobTitle: "Teacher", isEducator: true, email: "mey.people@example.test", campusIds: [campusId] });
    await assignTeacher(o, { sectionId: sec.id, personId: e.personId, startDate: "2026-09-01" });
    const s = await createStudent(o, { studentNumber: "S-010", displayName: "Sokha Keo", campusId });
    await enroll(o, { personId: s.personId, sectionId: sec.id, startDate: "2026-09-01" });
    expect((await employeeInvitations(o, e.personId)).length).toBe(0);
    const teacher = await makeUser("Teacher Mey", "mey.people@example.test");
    const inv = await createInvitation(o, { email: "mey.people@example.test", role: "teacher", personId: e.personId });
    expect((await employeeInvitations(o, e.personId)).map((i) => i.status)).toEqual(["pending"]);
    await acceptInvitation(teacher, tokenOf(inv.link));
    const t = await ctxFor(teacher, "people-a", TODAY);
    const r = await searchStudents(t, "sokha");
    expect(r.rows.map((x) => x.student_number)).toEqual(["S-010"]);
    expect((await searchStudents(t, "")).total).toBe(0);
    // The owner's search covers the whole institution.
    expect((await searchStudents(o, "sokha")).total).toBe(2);
  });

  it("guardian link respects unticked visibility, adult authorisation and candidate search", async () => {
    const adult = await createStudent(o, { studentNumber: "S-020", displayName: "Adult Learner", birthDate: "2000-01-01", campusId });
    const link = await addGuardianLink(o, {
      studentPersonId: adult.personId,
      name: "Parent One",
      relationship: "mother",
      canViewAttendance: true,
      canViewSchedule: false,
      canViewAnnouncements: false,
      studentAuthorized: false,
    });
    const [l] = await listGuardianLinks(o, adult.personId);
    expect([l.can_view_attendance, l.can_view_schedule, l.can_view_announcements]).toEqual([true, false, false]);
    expect(l.student_authorized_at).toBeNull();
    await setStudentAuthorization(o, link.id, true);
    expect((await listGuardianLinks(o, adult.personId))[0].student_authorized_at).not.toBeNull();
    // Existing people (e.g. a teacher who is also a parent) are offered, never merged.
    const c = await guardianCandidates(o, adult.personId, "mey");
    expect(c.map((x) => x.employee_number)).toEqual(["E-1"]);
    expect(await guardianCandidates(o, adult.personId, "m")).toEqual([]);
    await expectCode(addGuardianLink(o, { studentPersonId: adult.personId, guardianPersonId: link.guardianPersonId }), "conflict");
  });

  it("import wizard: inspect, preview with Khmer names, duplicate and invalid rows, commit selected, safe retry", async () => {
    const csv = [
      "Student ID,Name,Khmer name,Date of birth",
      "S-101,Vanna Lim,លឹម វណ្ណា,2014-03-02",
      "S-001,Duplicate Existing,,",
      ",Missing Id,,",
      "S-102,Sokha Chan,,2014-13-40",
      "S-103,Bopha Sok,សុខ បុប្ផា,",
      "S-104,Sokha Chan,,",
    ].join("\n");
    const ins = await inspectImport(o, "students", csv);
    expect(ins.rowCount).toBe(6);
    expect(ins.mapping.studentNumber).toBe("Student ID");
    expect(ins.mapping.localName).toBe("Khmer name");
    const job = await previewImport(o, "students", csv, ins.mapping);
    const st = Object.fromEntries(job.rows.map((r) => [r.row, r.status]));
    expect(st).toEqual({ 1: "valid", 2: "error", 3: "error", 4: "error", 5: "valid", 6: "review" });
    expect(job.rows[1].messages[0].key).toBe("people.import.idExists");
    await expectCode(commitImport(o, job.id, [1, 2]), "validation");
    const r1 = await commitImport(o, job.id, [1, 5]);
    expect(r1.created).toBe(2);
    const r2 = await commitImport(o, job.id, [1, 5, 6]);
    expect(r2).toEqual(r1);
    expect((await listStudents(o, { q: "លឹម" })).total).toBe(1);
    const errCsv = errorListCsv(await getImportJob(o, job.id), (k) => k);
    expect(errCsv.startsWith("\uFEFF")).toBe(true);
    expect(errCsv).toContain("people.import.idExists");
    await expectCode(inspectImport(o, "students", "a,b\n"), "validation");
  });

  it("campus-scoped administrators cannot change employees of another campus", async () => {
    const north = await addCampus(o, "North");
    const e = await createEmployee(o, { employeeNumber: "E-50", displayName: "Main Campus Clerk", jobTitle: "Office staff", campusIds: [campusId] });
    const dirUser = await makeUser("North Director", "north.dir@example.test");
    const inv = await createInvitation(o, { email: "north.dir@example.test", role: "director", campusId: north.id });
    await acceptInvitation(dirUser, tokenOf(inv.link));
    const d = await ctxFor(dirUser, "people-a", TODAY);
    const input = { employeeNumber: "E-50", displayName: "Renamed", jobTitle: "Office staff", campusIds: [campusId] };
    await expectCode(updateEmployee(d, e.personId, input), "forbidden");
    await expectCode(createEmployee(d, { employeeNumber: "E-51", displayName: "X", jobTitle: "Driver", campusIds: [campusId] }), "forbidden");
    const ok = await createEmployee(d, { employeeNumber: "E-52", displayName: "North Driver", jobTitle: "Driver", campusIds: [north.id] });
    await updateEmployee(d, ok.personId, { employeeNumber: "E-52", displayName: "North Driver B", jobTitle: "Driver", campusIds: [north.id] });
    const [row] = await systemQuery<{ display_name: string }>("select display_name from people where id=$1", [ok.personId]);
    expect(row.display_name).toBe("North Driver B");
  });
});
