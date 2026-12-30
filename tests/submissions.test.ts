// Assignments and submissions (phase 2 milestone 2).
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, assignTeacher } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";
import { createAssessment, getAssessment } from "@/server/services/gradebook";
import {
  myAssignments,
  getMyAssignment,
  submitAssignment,
  teacherAssignments,
  assignmentSubmissions,
  submissionFile,
  learnerAssignmentStatus,
  detectFileKind,
} from "@/server/services/submissions";

const TODAY = "2026-12-22";
const START = "2026-09-01";
const BEFORE_DUE = new Date("2099-12-24T03:00:00Z"); // 10:00 in Phnom Penh, before the 25th 17:00 deadline. Far ahead, so the tests never expire
const AFTER_DUE = new Date("2099-12-26T03:00:00Z");

const txt = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PDF = txt("%PDF-1.4\n% synthetic test file\n");

interface Fx {
  owner: UserRow;
  teacher: UserRow;
  otherTeacher: UserRow;
  registrar: UserRow;
  student: UserRow;
  student2: UserRow;
  outsider: UserRow;
  guardian: UserRow;
  blockedGuardian: UserRow;
  learners: string[];
  strictId: string; // no late work
  lenientId: string; // late work allowed
  owner2: UserRow;
}
let fx: Fx;
const ctx = (u: UserRow, slug = "subm") => ctxFor(u, slug, TODAY);

async function invite(o: Awaited<ReturnType<typeof ctxFor>>, name: string, email: string, role: string, personId?: string) {
  const u = await makeUser(name, email);
  await acceptInvitation(u, tokenOf((await createInvitation(o, { email, role, personId: personId ?? null })).link));
  return u;
}

beforeAll(async () => {
  await freshDb();
  const owner = await makeUser("Owner Subm");
  await makeInstitution(owner, "subm");
  const o = await ctxFor(owner, "subm", TODAY);
  const [campus] = await listCampuses(o);
  const sec = await createSection(o, { name: "Grade 10A", kind: "homeroom", campusId: campus.id });
  const other = await createSection(o, { name: "Grade 10B", kind: "homeroom", campusId: campus.id });
  const t1 = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher A", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "ta@example.test" });
  const t2 = await createEmployee(o, { employeeNumber: "E-2", displayName: "Teacher B", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "tb@example.test" });
  const reg = await createEmployee(o, { employeeNumber: "E-3", displayName: "Registrar C", jobTitle: "Registrar", isEducator: false, campusIds: [campus.id], email: "rc@example.test" });
  await assignTeacher(o, { sectionId: sec.id, personId: t1.personId, startDate: START });
  await assignTeacher(o, { sectionId: other.id, personId: t2.personId, startDate: START });
  const learners: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const s = await createStudent(o, { studentNumber: `S-${i}`, displayName: `Pupil ${i}`, campusId: campus.id });
    await enroll(o, { personId: s.personId, sectionId: sec.id, startDate: START });
    learners.push(s.personId);
  }
  const out = await createStudent(o, { studentNumber: "S-9", displayName: "Pupil Other", campusId: campus.id });
  await enroll(o, { personId: out.personId, sectionId: other.id, startDate: START });

  const teacher = await invite(o, "Teacher A", "ta@example.test", "teacher", t1.personId);
  const otherTeacher = await invite(o, "Teacher B", "tb@example.test", "teacher", t2.personId);
  const registrar = await invite(o, "Registrar C", "rc@example.test", "registrar", reg.personId);
  const student = await invite(o, "Pupil 1", "p1@example.test", "student", learners[0]);
  const student2 = await invite(o, "Pupil 2", "p2@example.test", "student", learners[1]);
  const outsider = await invite(o, "Pupil Other", "p9@example.test", "student", out.personId);
  const g1 = await addGuardianLink(o, { studentPersonId: learners[0], name: "Parent One", email: "pg1@example.test", relationship: "mother" });
  const guardian = await invite(o, "Parent One", "pg1@example.test", "guardian", g1.guardianPersonId);
  const g2 = await addGuardianLink(o, { studentPersonId: learners[0], name: "Parent Two", email: "pg2@example.test", relationship: "father" });
  const blockedGuardian = await invite(o, "Parent Two", "pg2@example.test", "guardian", g2.guardianPersonId);
  await systemQuery("update guardian_links set can_view_results=false where id=$1", [g2.id]);

  const tctx = await ctxFor(teacher, "subm", TODAY);
  const strict = await createAssessment(tctx, { sectionId: sec.id, title: "Essay (on time only)", kind: "assignment", maxScore: 20, weight: 1, acceptsSubmissions: true, dueAt: "2099-12-25T17:00", allowLate: false });
  const lenient = await createAssessment(tctx, { sectionId: sec.id, title: "Poster (late allowed)", kind: "assignment", maxScore: 10, weight: 1, acceptsSubmissions: true, dueAt: "2099-12-25T17:00", allowLate: true });

  const owner2 = await makeUser("Owner Subm Two");
  await makeInstitution(owner2, "subm-two");
  fx = { owner, teacher, otherTeacher, registrar, student, student2, outsider, guardian, blockedGuardian, learners, strictId: strict.id, lenientId: lenient.id, owner2 };
});

describe("file checks", () => {
  it("accepts allowed types by content and rejects mismatches", () => {
    expect(detectFileKind("a.pdf", PDF)).toBe("pdf");
    expect(detectFileKind("a.png", PNG)).toBe("png");
    expect(detectFileKind("a.jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(detectFileKind("a.docx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe("docx");
    expect(detectFileKind("notes.txt", txt("ក្រដាស hello"))).toBe("txt");
    expect(detectFileKind("fake.pdf", txt("not a pdf"))).toBeNull();
    expect(detectFileKind("fake.png", PDF)).toBeNull();
    expect(detectFileKind("bin.txt", new Uint8Array([0x41, 0x00, 0x42]))).toBeNull();
    expect(detectFileKind("run.exe", txt("MZ"))).toBeNull();
  });
});

describe("submissions", () => {
  it("students see their assignments; attempts keep history; submit is idempotent", async () => {
    const s = await ctx(fx.student);
    const list = await myAssignments(s);
    expect(list.map((a) => a.title)).toEqual(["Essay (on time only)", "Poster (late allowed)"]);
    expect(list.every((a) => a.status === "open")).toBe(true);
    // A learner of another section cannot open it.
    await expectCode(getMyAssignment(await ctx(fx.outsider), fx.strictId), "not_found");
    // Empty submission is rejected.
    await expectCode(submitAssignment(s, { assessmentId: fx.strictId, body: "  ", submitKey: "k-empty-0001" }, BEFORE_DUE), "validation");

    const first = await submitAssignment(s, { assessmentId: fx.strictId, body: "My first draft", submitKey: "k-first-0001", files: [{ name: "draft.txt", data: txt("draft text") }] }, BEFORE_DUE);
    expect(first).toMatchObject({ attempt: 1, isLate: false, replay: false });
    // Retry after a lost response: same key → the stored attempt, nothing new.
    const again = await submitAssignment(s, { assessmentId: fx.strictId, body: "My first draft", submitKey: "k-first-0001", files: [{ name: "draft.txt", data: txt("draft text") }] }, BEFORE_DUE);
    expect(again).toMatchObject({ id: first.id, attempt: 1, replay: true });
    // Reusing a key for a different assignment is a conflict.
    await expectCode(submitAssignment(s, { assessmentId: fx.lenientId, body: "x", submitKey: "k-first-0001" }, BEFORE_DUE), "conflict");
    // Resubmitting before the deadline creates attempt 2 and keeps attempt 1.
    const second = await submitAssignment(s, { assessmentId: fx.strictId, body: "Final version", submitKey: "k-second-0001", files: [{ name: "final.pdf", data: PDF }, { name: "chart.png", data: PNG }] }, BEFORE_DUE);
    expect(second.attempt).toBe(2);
    const view = await getMyAssignment(s, fx.strictId);
    expect(view.attempts.map((a) => a.attempt)).toEqual([2, 1]);
    expect(view.attempts[0].files.map((f) => f.filename)).toEqual(["final.pdf", "chart.png"]);
    expect(view.attempts[1].body).toBe("My first draft");
    expect(view.status).toBe("submitted");
  });

  it("late rules: closed without late work, flagged late when allowed", async () => {
    const s2 = await ctx(fx.student2);
    const closed = (await expectCode(submitAssignment(s2, { assessmentId: fx.strictId, body: "too late", submitKey: "k-late-0001" }, AFTER_DUE), "conflict")) as { messageKey: string };
    expect(closed.messageKey).toBe("assignments.error.closed");
    const late = await submitAssignment(s2, { assessmentId: fx.lenientId, body: "late poster", submitKey: "k-late-0002" }, AFTER_DUE);
    expect(late).toMatchObject({ attempt: 1, isLate: true });
    // Teacher view: latest attempt, late flag, history; link to the result row via the gradebook.
    const t = await ctx(fx.teacher);
    const subs = await assignmentSubmissions(t, fx.lenientId);
    const p2 = subs.learners.find((l) => l.person_id === fx.learners[1])!;
    expect(p2.status).toBe("late");
    expect(subs.canMark).toBe(true);
    const gb = await getAssessment(t, fx.lenientId);
    expect(gb.rows.find((r) => r.person_id === fx.learners[1])!.submission).toMatchObject({ attempt: 1, is_late: true });
    const all = await teacherAssignments(t);
    expect(all.find((a) => a.id === fx.lenientId)).toMatchObject({ submitted: 1, late: 1, enrolled: 2 });
  });

  it("rejects wrong file types, too many files and oversized files", async () => {
    const s = await ctx(fx.student);
    const e1 = (await expectCode(submitAssignment(s, { assessmentId: fx.lenientId, submitKey: "k-type-0001", files: [{ name: "report.pdf", data: txt("plain text pretending") }] }, BEFORE_DUE), "validation")) as {
      messageKey: string;
    };
    expect(e1.messageKey).toBe("assignments.error.fileType");
    await expectCode(submitAssignment(s, { assessmentId: fx.lenientId, submitKey: "k-type-0002", files: [{ name: "virus.exe", data: txt("MZ") }] }, BEFORE_DUE), "validation");
    const four = [1, 2, 3, 4].map((i) => ({ name: `n${i}.txt`, data: txt(`note ${i}`) }));
    const e2 = (await expectCode(submitAssignment(s, { assessmentId: fx.lenientId, submitKey: "k-many-0001", files: four }, BEFORE_DUE), "validation")) as { messageKey: string };
    expect(e2.messageKey).toBe("assignments.error.tooManyFiles");
    const big = new Uint8Array(5_000_001).fill(0x61);
    const e3 = (await expectCode(submitAssignment(s, { assessmentId: fx.lenientId, submitKey: "k-big-0001", files: [{ name: "big.txt", data: big }] }, BEFORE_DUE), "validation")) as { messageKey: string };
    expect(e3.messageKey).toBe("assignments.error.fileTooLarge");
    // Nothing was stored by the rejected attempts.
    expect((await getMyAssignment(s, fx.lenientId)).attempts).toHaveLength(0);
  });

  it("file downloads re-check access", async () => {
    const s = await ctx(fx.student);
    const fileId = (await getMyAssignment(s, fx.strictId)).attempts[0].files[0].id;
    const own = await submissionFile(s, fileId);
    expect(own.filename).toBe("final.pdf");
    expect(own.contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(own.data)).toBe(new TextDecoder().decode(PDF));
    // Teacher of the section and grades.view in scope may read it.
    expect((await submissionFile(await ctx(fx.teacher), fileId)).filename).toBe("final.pdf");
    expect((await submissionFile(await ctx(fx.registrar), fileId)).filename).toBe("final.pdf");
    // Another learner, a teacher of another section, a guardian and another institution may not.
    await expectCode(submissionFile(await ctx(fx.student2), fileId), "not_found");
    await expectCode(submissionFile(await ctx(fx.otherTeacher), fileId), "not_found");
    await expectCode(submissionFile(await ctx(fx.guardian), fileId), "not_found");
    await expectCode(submissionFile(await ctx(fx.owner2, "subm-two"), fileId), "not_found");
    await expectCode(assignmentSubmissions(await ctx(fx.otherTeacher), fx.strictId), "not_found");
    await expectCode(assignmentSubmissions(await ctx(fx.owner2, "subm-two"), fx.strictId), "not_found");
  });

  it("guardians see status only, and only with results allowed", async () => {
    const g = await ctx(fx.guardian);
    const st = await learnerAssignmentStatus(g, fx.learners[0]);
    expect(st.map((x) => [x.title, x.status])).toEqual([
      ["Essay (on time only)", "submitted"],
      ["Poster (late allowed)", "open"],
    ]);
    expect(Object.keys(st[0]).sort()).toEqual(["course_name", "due_at", "id", "section_name", "status", "title"]);
    await expectCode(learnerAssignmentStatus(await ctx(fx.blockedGuardian), fx.learners[0]), "not_found");
    await expectCode(learnerAssignmentStatus(g, fx.learners[1]), "not_found");
  });

  it("module off denies everything", async () => {
    await systemQuery(`update institutions set modules = modules || '{"assignments": false}'::jsonb where slug='subm'`);
    try {
      await expectCode(myAssignments(await ctx(fx.student)), "forbidden");
      await expectCode(submitAssignment(await ctx(fx.student), { assessmentId: fx.lenientId, body: "x", submitKey: "k-off-0001" }, BEFORE_DUE), "forbidden");
      await expectCode(teacherAssignments(await ctx(fx.teacher)), "forbidden");
      await expectCode(learnerAssignmentStatus(await ctx(fx.guardian), fx.learners[0]), "forbidden");
    } finally {
      await systemQuery(`update institutions set modules = modules - 'assignments' where slug='subm'`);
    }
    // Switching off the gradebook switches off assignments too (module dependency).
    await systemQuery(`update institutions set modules = modules || '{"gradebook": false}'::jsonb where slug='subm'`);
    try {
      await expectCode(myAssignments(await ctx(fx.student)), "forbidden");
    } finally {
      await systemQuery(`update institutions set modules = modules - 'gradebook' where slug='subm'`);
    }
    expect((await myAssignments(await ctx(fx.student))).length).toBe(2);
  });
});
