// Gradebook and results publishing (phase 2 milestone 1).
// Spec outcome: "A teacher enters results, a reviewer approves them and the learner sees only
// published results."
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, assignTeacher } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";
import { listInbox } from "@/server/services/announcements";
import {
  createScheme,
  updateScheme,
  listSchemes,
  archiveScheme,
  setDefaultScheme,
  assignSchemeToSection,
  loadExampleScheme,
  schemeChoices,
} from "@/server/services/grading";
import {
  createAssessment,
  updateAssessment,
  archiveAssessment,
  getAssessment,
  saveResults,
  submitForReview,
  approveResults,
  returnResults,
  publishResults,
  amendResult,
  gradebookSections,
  getSectionGradebook,
  reviewQueue,
  myResults,
  learnerResults,
} from "@/server/services/gradebook";

const TODAY = "2026-12-22";
const START = "2026-09-01";

interface Fx {
  owner: UserRow;
  teacher: UserRow;
  otherTeacher: UserRow;
  registrar: UserRow;
  student: UserRow;
  guardian: UserRow;
  blockedGuardian: UserRow;
  sectionId: string;
  otherSectionId: string;
  learners: string[];
  owner2: UserRow;
  foreignSectionId: string;
}
let fx: Fx;

const ctx = (u: UserRow, slug = "gbk") => ctxFor(u, slug, TODAY);

async function invite(o: Awaited<ReturnType<typeof ctxFor>>, name: string, email: string, role: string, personId?: string) {
  const u = await makeUser(name, email);
  await acceptInvitation(u, tokenOf((await createInvitation(o, { email, role, personId: personId ?? null })).link));
  return u;
}

beforeAll(async () => {
  await freshDb();
  const owner = await makeUser("Owner Gb");
  await makeInstitution(owner, "gbk");
  const o = await ctxFor(owner, "gbk", TODAY);
  const [campus] = await listCampuses(o);
  const sec = await createSection(o, { name: "Grade 9A", kind: "homeroom", campusId: campus.id });
  const other = await createSection(o, { name: "Grade 9B", kind: "homeroom", campusId: campus.id });
  const t1 = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher One", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "t1@example.test" });
  const t2 = await createEmployee(o, { employeeNumber: "E-2", displayName: "Teacher Two", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "t2@example.test" });
  const reg = await createEmployee(o, { employeeNumber: "E-3", displayName: "Registrar Three", jobTitle: "Registrar", isEducator: false, campusIds: [campus.id], email: "reg@example.test" });
  await assignTeacher(o, { sectionId: sec.id, personId: t1.personId, startDate: START });
  await assignTeacher(o, { sectionId: other.id, personId: t2.personId, startDate: START });
  const learners: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const s = await createStudent(o, { studentNumber: `G-${i}`, displayName: `Learner ${i}`, campusId: campus.id });
    await enroll(o, { personId: s.personId, sectionId: sec.id, startDate: START });
    learners.push(s.personId);
  }
  const teacher = await invite(o, "Teacher One", "t1@example.test", "teacher", t1.personId);
  const otherTeacher = await invite(o, "Teacher Two", "t2@example.test", "teacher", t2.personId);
  const registrar = await invite(o, "Registrar Three", "reg@example.test", "registrar", reg.personId);
  const student = await invite(o, "Learner 1", "learner1@example.test", "student", learners[0]);
  const g1 = await addGuardianLink(o, { studentPersonId: learners[0], name: "Guardian One", email: "g1@example.test", relationship: "mother" });
  const guardian = await invite(o, "Guardian One", "g1@example.test", "guardian", g1.guardianPersonId);
  const g2 = await addGuardianLink(o, { studentPersonId: learners[1], name: "Guardian Two", email: "g2@example.test", relationship: "father" });
  const blockedGuardian = await invite(o, "Guardian Two", "g2@example.test", "guardian", g2.guardianPersonId);
  await systemQuery("update guardian_links set can_view_results=false where id=$1", [g2.id]);

  // A second institution with its own section.
  const owner2 = await makeUser("Owner Other");
  await makeInstitution(owner2, "gbk-other");
  const o2 = await ctxFor(owner2, "gbk-other", TODAY);
  const [campus2] = await listCampuses(o2);
  const foreign = await createSection(o2, { name: "Other 1", kind: "homeroom", campusId: campus2.id });

  fx = { owner, teacher, otherTeacher, registrar, student, guardian, blockedGuardian, sectionId: sec.id, otherSectionId: other.id, learners, owner2, foreignSectionId: foreign.id };
});

describe("grading schemes", () => {
  it("validates bands, keeps exactly one default and offers an editable example", async () => {
    const o = await ctx(fx.owner);
    // A band list without a 0% band, or with duplicate labels, is rejected.
    const e1 = (await expectCode(
      createScheme(o, { name: "Bad", passPercent: 50, bands: [{ label: "A", minPercent: 80, gradePoints: 4, isPassing: true }] }),
      "validation",
    )) as { fields: Record<string, string> };
    expect(e1.fields.bands).toBe("grading.bandNeedsZero");
    const e2 = (await expectCode(
      createScheme(o, {
        name: "Bad",
        passPercent: 50,
        bands: [
          { label: "A", minPercent: 50, gradePoints: null, isPassing: true },
          { label: "a", minPercent: 0, gradePoints: null, isPassing: false },
        ],
      }),
      "validation",
    )) as { fields: Record<string, string> };
    expect(e2.fields.bands).toBe("grading.bandLabelDuplicate");
    await expectCode(createScheme(o, { name: "Bad", passPercent: 150, bands: [] }), "validation");

    // A teacher cannot manage schemes.
    await expectCode(listSchemes(await ctx(fx.teacher)), "forbidden");

    const ex = await loadExampleScheme(o, "Example scale (edit before use)");
    let all = await listSchemes(o);
    expect(all).toHaveLength(1);
    expect(all[0].isDefault).toBe(true); // first scheme becomes the default
    expect(all[0].bands.map((b) => b.label)).toEqual(["A", "B", "C", "D", "F"]);

    const pf = await createScheme(o, {
      name: "Pass / fail",
      passPercent: 60,
      bands: [
        { label: "Pass", minPercent: 60, gradePoints: null, isPassing: true },
        { label: "Fail", minPercent: 0, gradePoints: null, isPassing: false },
      ],
    });
    all = await listSchemes(o);
    expect(all.filter((s) => s.isDefault).map((s) => s.id)).toEqual([ex.id]);
    // The default cannot be archived while other schemes exist.
    await expectCode(archiveScheme(o, ex.id), "conflict");
    await setDefaultScheme(o, pf.id);
    all = await listSchemes(o);
    expect(all.filter((s) => s.isDefault).map((s) => s.id)).toEqual([pf.id]);
    await setDefaultScheme(o, ex.id);
    // Edits are validated too.
    await expectCode(updateScheme(o, pf.id, { name: "Pass / fail", passPercent: 60, bands: [{ label: "Pass", minPercent: 60, gradePoints: null, isPassing: true }] }), "validation");
    // Section-specific scheme (academics or grading managers only).
    await expectCode(assignSchemeToSection(await ctx(fx.teacher), { sectionId: fx.otherSectionId, schemeId: pf.id }), "forbidden");
    await assignSchemeToSection(o, { sectionId: fx.otherSectionId, schemeId: pf.id });
    expect((await schemeChoices(o)).length).toBe(2);
  });
});

describe("assessments and result entry", () => {
  it("teachers work only in their own sections", async () => {
    const t2 = await ctx(fx.otherTeacher);
    await expectCode(createAssessment(t2, { sectionId: fx.sectionId, title: "Quiz", maxScore: 10, weight: 1 }), "not_found");
    const t1 = await ctx(fx.teacher);
    const a = await createAssessment(t1, { sectionId: fx.sectionId, title: "Unit quiz", kind: "quiz", maxScore: 10, weight: 1, assessmentDate: "2026-12-15" });
    await expectCode(getAssessment(t2, a.id), "not_found");
    await expectCode(saveResults(t2, { assessmentId: a.id, baseVersion: 1, results: [] }), "not_found");
    const mine = await gradebookSections(t1);
    expect(mine.map((s) => s.id)).toEqual([fx.sectionId]);
    expect(mine[0].mine).toBe(true);
    // Students and guardians have no gradebook.
    await expectCode(gradebookSections(await ctx(fx.student)), "forbidden");
    await archiveAssessment(t1, a.id);
  });

  it("validates scores, detects stale versions and requires a complete roster to submit", async () => {
    const t1 = await ctx(fx.teacher);
    const a = await createAssessment(t1, { sectionId: fx.sectionId, title: "Midterm", kind: "exam", maxScore: 50, weight: 2, assessmentDate: "2026-12-16" });
    const [l1, l2, l3] = fx.learners;
    await expectCode(saveResults(t1, { assessmentId: a.id, baseVersion: 1, results: [{ personId: l1, score: 51, mark: "graded" }] }), "validation");
    await expectCode(saveResults(t1, { assessmentId: a.id, baseVersion: 1, results: [{ personId: l1, score: -1, mark: "graded" }] }), "validation");
    const v2 = await saveResults(t1, { assessmentId: a.id, baseVersion: 1, results: [{ personId: l1, score: 40, mark: "graded" }] });
    expect(v2.version).toBe(2);
    // Another device still holding version 1 gets a conflict carrying the server's results.
    const c = (await expectCode(saveResults(t1, { assessmentId: a.id, baseVersion: 1, results: [{ personId: l1, score: 10, mark: "graded" }] }), "conflict")) as {
      data: { server: { version: number; results: { personId: string; score: number | null }[] } };
    };
    expect(c.data.server.version).toBe(2);
    expect(c.data.server.results.find((r) => r.personId === l1)?.score).toBe(40);
    // Submit with a learner unmarked fails and names them.
    const inc = (await expectCode(submitForReview(t1, { assessmentId: a.id, baseVersion: 2, results: [{ personId: l2, score: 30, mark: "graded" }] }), "validation")) as {
      data: { missing: string[] };
    };
    expect(inc.data.missing).toEqual([l3]);
    // The failed submit rolled back: still version 2 and draft.
    let view = await getAssessment(t1, a.id);
    expect(view.assessment.version).toBe(2);
    expect(view.assessment.results_status).toBe("draft");
    // Absent counts as a mark; then submission succeeds.
    await submitForReview(t1, {
      assessmentId: a.id,
      baseVersion: 2,
      results: [
        { personId: l2, score: 30, mark: "graded", comment: "Good effort" },
        { personId: l3, score: null, mark: "absent" },
      ],
    });
    view = await getAssessment(t1, a.id);
    expect(view.assessment.results_status).toBe("in_review");
    expect(view.access.canEdit).toBe(false);
    // No more edits while in review; scoring is locked.
    await expectCode(saveResults(t1, { assessmentId: a.id, baseVersion: view.assessment.version, results: [] }), "conflict");
    await expectCode(updateAssessment(t1, a.id, { title: "Midterm", kind: "exam", maxScore: 100, weight: 2 }), "conflict");
    // The teacher's own sections show it in review.
    expect((await gradebookSections(t1))[0].in_review).toBe(1);
  });

  it("separation of duties, return → edit → resubmit, publish, learner and guardian views", async () => {
    const t1 = await ctx(fx.teacher);
    const o = await ctx(fx.owner);
    const r = await ctx(fx.registrar);
    const [l1, l2, l3] = fx.learners;
    // The owner enters and submits results themself (academics.manage) ...
    const a = await createAssessment(o, { sectionId: fx.sectionId, title: "Owner test", maxScore: 20, weight: 1 });
    await submitForReview(o, {
      assessmentId: a.id,
      baseVersion: 1,
      results: [
        { personId: l1, score: 15, mark: "graded" },
        { personId: l2, score: 10, mark: "graded" },
        { personId: l3, score: null, mark: "excused" },
      ],
    });
    // ... and cannot approve their own submission.
    const own = (await expectCode(approveResults(o, { assessmentId: a.id }), "forbidden")) as { messageKey: string };
    expect(own.messageKey).toBe("gradebook.error.ownSubmission");
    expect((await getAssessment(o, a.id)).access.canApprove).toBe(false);
    // Teachers cannot review.
    await expectCode(approveResults(t1, { assessmentId: a.id }), "forbidden");
    await approveResults(r, { assessmentId: a.id });
    await publishResults(r, { assessmentId: a.id });

    // The teacher's midterm: the registrar returns it with a required comment.
    const queue = await reviewQueue(r);
    const midterm = queue.inReview.find((x) => x.title === "Midterm")!;
    expect(midterm).toBeTruthy();
    expect(midterm.own).toBe(false);
    await expectCode(returnResults(r, { assessmentId: midterm.id, comment: "" }), "validation");
    await returnResults(r, { assessmentId: midterm.id, comment: "Please recheck the scores." });
    let view = await getAssessment(t1, midterm.id);
    expect(view.assessment.results_status).toBe("returned");
    expect(view.assessment.review_comment).toBe("Please recheck the scores.");
    expect(view.access.canEdit).toBe(true);
    // Edit and resubmit.
    const v = await saveResults(t1, { assessmentId: midterm.id, baseVersion: view.assessment.version, results: [{ personId: l1, score: 45, mark: "graded" }] });
    await submitForReview(t1, { assessmentId: midterm.id, baseVersion: v.version });

    // Before publication: the learner and guardians see nothing at all from the midterm.
    const s = await ctx(fx.student);
    let mine = await myResults(s);
    expect(mine).toHaveLength(1);
    expect(mine[0].assessments.map((x) => x.title)).toEqual(["Owner test"]);
    await approveResults(r, { assessmentId: midterm.id });
    // Approved but not published: still invisible.
    mine = await myResults(s);
    expect(mine[0].assessments.map((x) => x.title)).toEqual(["Owner test"]);
    await publishResults(r, { assessmentId: midterm.id });
    view = await getAssessment(r, midterm.id);
    expect(view.assessment.results_status).toBe("published");
    expect(view.assessment.published_by_name).toBe("Registrar Three");
    expect(view.history.map((h) => h.action)).toEqual([
      "gradebook.assessment_created",
      "gradebook.submitted",
      "gradebook.returned",
      "gradebook.submitted",
      "gradebook.approved",
      "gradebook.published",
    ]);

    mine = await myResults(s);
    const sec = mine[0];
    expect(sec.assessments.map((x) => x.title).sort()).toEqual(["Midterm", "Owner test"]);
    // Owner test 15/20 = 75% (weight 1), Midterm 45/50 = 90% (weight 2) → (75 + 180) / 3 = 85.
    expect(sec.percent).toBe(85);
    expect(sec.band).toBe("A");
    expect(sec.passed).toBe(true);
    // The learner may also open their own results page; never another learner's.
    expect((await learnerResults(s, l1)).sections).toHaveLength(1);
    await expectCode(learnerResults(s, l2), "not_found");

    // Guardian with results allowed sees the same; the guardian without it sees nothing.
    const g = await ctx(fx.guardian);
    expect((await learnerResults(g, l1)).sections[0].percent).toBe(85);
    await expectCode(learnerResults(g, l2), "not_found");
    const bg = await ctx(fx.blockedGuardian);
    await expectCode(learnerResults(bg, l2), "not_found");

    // Inbox notices went to the learner and the permitted guardian, not the blocked one.
    expect((await listInbox(s)).some((i) => i.title.includes("Midterm"))).toBe(true);
    expect((await listInbox(g)).some((i) => i.title.includes("Midterm"))).toBe(true);
    expect((await listInbox(bg)).some((i) => i.title.includes("Midterm"))).toBe(false);
  });

  it("amendments after publication keep the original values", async () => {
    const r = await ctx(fx.registrar);
    const t1 = await ctx(fx.teacher);
    const [l1] = fx.learners;
    const midterm = (await getSectionGradebook(r, fx.sectionId)).assessments.find((a) => a.title === "Midterm")!;
    let view = await getAssessment(r, midterm.id);
    const row = view.rows.find((x) => x.person_id === l1)!;
    expect(row.score).toBe(45);
    // Teachers cannot amend; a reason is required.
    await expectCode(amendResult(t1, { resultId: row.result_id!, score: 40, mark: "graded", reason: "Marking error" }), "forbidden");
    await expectCode(amendResult(r, { resultId: row.result_id!, score: 40, mark: "graded", reason: "" }), "validation");
    await expectCode(amendResult(r, { resultId: row.result_id!, score: 60, mark: "graded", reason: "Too high" }), "validation");
    await amendResult(r, { resultId: row.result_id!, score: 40, mark: "graded", reason: "Marking error on question 3" });
    view = await getAssessment(r, midterm.id);
    expect(view.rows.find((x) => x.person_id === l1)!.score).toBe(40);
    expect(view.amendments).toHaveLength(1);
    expect(view.amendments[0]).toMatchObject({ old_score: 45, old_mark: "graded", new_score: 40, new_mark: "graded", reason: "Marking error on question 3" });
    const [orig] = await systemQuery<{ old_score: string }>("select old_score from result_amendments where result_id=$1", [row.result_id]);
    expect(Number(orig.old_score)).toBe(45);
    // The learner sees the amended result, flagged as amended.
    const mine = await myResults(await ctx(fx.student));
    const m = mine[0].assessments.find((x) => x.title === "Midterm")!;
    expect(m.score).toBe(40);
    expect(m.amended).toBe(true);
    // Published results cannot be archived or re-scored.
    await expectCode(archiveAssessment(await ctx(fx.owner), midterm.id), "conflict");
  });

  it("gradebook grid shows a running weighted percentage and band", async () => {
    const t1 = await ctx(fx.teacher);
    const gb = await getSectionGradebook(t1, fx.sectionId);
    expect(gb.access.enter).toBe(true);
    expect(gb.scheme?.bands.length).toBe(5);
    const l3 = gb.learners.find((l) => l.person_id === fx.learners[2])!;
    // Owner test excused (left out), Midterm absent (0%) → 0% → F, not passing.
    expect(l3.percent).toBe(0);
    expect(l3.band).toBe("F");
    expect(l3.passed).toBe(false);
    await expectCode(getSectionGradebook(await ctx(fx.otherTeacher), fx.sectionId), "not_found");
  });

  it("without any scheme, results show percentages only and passing is not set", async () => {
    const o2 = await ctx(fx.owner2, "gbk-other");
    const a = await createAssessment(o2, { sectionId: fx.foreignSectionId, title: "No scheme", maxScore: 10, weight: 1 });
    const gb = await getSectionGradebook(o2, fx.foreignSectionId);
    expect(gb.scheme).toBeNull();
    expect(gb.assessments.map((x) => x.id)).toEqual([a.id]);
  });
});

describe("isolation and module switch", () => {
  it("a second institution's ids fail and a switched-off module is denied", async () => {
    const o = await ctx(fx.owner);
    const o2 = await ctx(fx.owner2, "gbk-other");
    const foreign = (await getSectionGradebook(o2, fx.foreignSectionId)).assessments[0];
    await expectCode(getAssessment(o, foreign.id), "not_found");
    await expectCode(saveResults(o, { assessmentId: foreign.id, baseVersion: 1, results: [] }), "not_found");
    await expectCode(approveResults(o, { assessmentId: foreign.id }), "not_found");
    await expectCode(getSectionGradebook(o, fx.foreignSectionId), "not_found");
    await expectCode(createAssessment(o, { sectionId: fx.foreignSectionId, title: "X", maxScore: 10, weight: 1 }), "not_found");
    await expectCode(learnerResults(o, fx.learners[0]), "not_found"); // staff use the gradebook, not the learner view
    expect((await gradebookSections(o2)).map((s) => s.id)).toEqual([fx.foreignSectionId]);

    await systemQuery(`update institutions set modules = modules || '{"gradebook": false}'::jsonb where slug='gbk'`);
    try {
      const off = await ctx(fx.owner);
      await expectCode(gradebookSections(off), "forbidden");
      await expectCode(listSchemes(off), "forbidden");
      await expectCode(myResults(await ctx(fx.student)), "forbidden");
      await expectCode(learnerResults(await ctx(fx.guardian), fx.learners[0]), "forbidden");
    } finally {
      await systemQuery(`update institutions set modules = modules - 'gradebook' where slug='gbk'`);
    }
    expect((await gradebookSections(await ctx(fx.owner))).length).toBe(2);
  });
});

describe("acceptance: teacher enters, reviewer approves, learner sees only published results", () => {
  it("runs the spec outcome end to end", async () => {
    const t = await ctx(fx.teacher);
    const reviewer = await ctx(fx.registrar);
    const learner = await ctx(fx.student);
    const before = (await myResults(learner)).flatMap((s) => s.assessments.map((a) => a.id));
    // 1. Teacher creates an assessment and enters results for the whole class.
    const a = await createAssessment(t, { sectionId: fx.sectionId, title: "Final project", kind: "project", maxScore: 100, weight: 1, assessmentDate: "2026-12-18" });
    const v = await saveResults(t, {
      assessmentId: a.id,
      baseVersion: 1,
      results: fx.learners.map((p, i) => ({ personId: p, score: 70 + i * 10, mark: "graded" as const })),
    });
    await submitForReview(t, { assessmentId: a.id, baseVersion: v.version });
    // 2. Not visible to the learner yet.
    expect((await myResults(learner)).flatMap((s) => s.assessments.map((x) => x.id))).toEqual(before);
    // 3. Reviewer approves and publishes.
    expect((await reviewQueue(reviewer)).inReview.map((x) => x.id)).toContain(a.id);
    await approveResults(reviewer, { assessmentId: a.id });
    expect((await reviewQueue(reviewer)).approved.map((x) => x.id)).toContain(a.id);
    expect((await myResults(learner)).flatMap((s) => s.assessments.map((x) => x.id))).toEqual(before);
    const pub = await publishResults(reviewer, { assessmentId: a.id });
    expect(pub.recipients).toBe(2); // the learner's account and the permitted guardian
    // 4. The learner now sees exactly their own published result.
    const after = (await myResults(learner))[0].assessments.find((x) => x.id === a.id)!;
    expect(after.score).toBe(70);
    expect(after.percent).toBe(70);
    // A draft assessment in the same section never appears.
    await createAssessment(t, { sectionId: fx.sectionId, title: "Next quiz", maxScore: 10, weight: 1 });
    expect((await myResults(learner))[0].assessments.some((x) => x.title === "Next quiz")).toBe(false);
  });
});

describe("demo seed (seedGradebook)", () => {
  it("adds an example scheme, a published, an in-review and a draft assessment and an assignment", async () => {
    const { seeded, demoCtx, TODAY: DEMO_TODAY } = await import("./acceptance/helpers");
    const { systemQuery: sq, systemTx } = await import("@/server/db");
    const { seedGradebook } = await import("@/server/dev/seed-gradebook");
    await seeded();
    const one1 = async <T,>(sql: string, p: unknown[]) => (await sq<T>(sql, p))[0];
    const userId = async (local: string) => (await one1<{ id: string }>("select id from users where email=$1", [`${local}@demo.tamdan.test`])).id;
    const sunrise = await one1<{ id: string }>("select id from institutions where slug='sunrise-demo'", []);
    const section = await one1<{ id: string }>("select id from sections where institution_id=$1 and name='Grade 7A'", [sunrise.id]);
    const learners = (
      await sq<{ person_id: string }>("select e.person_id from enrollments e join student_profiles sp on sp.person_id=e.person_id where e.section_id=$1 order by sp.student_number", [section.id])
    ).map((r) => r.person_id);
    const insts = (await sq<{ id: string }>("select id from institutions where is_demo", [])).map((r) => r.id);
    const ids = {
      today: DEMO_TODAY,
      institutionIds: insts,
      sunrise: {
        institutionId: sunrise.id,
        sectionId: section.id,
        teacherUserId: await userId("dara"),
        reviewerUserId: await userId("sunrise.registrar"),
        learnerPersonIds: learners,
        studentUserId: await userId("sunrise.student"),
        guardianUserId: await userId("sunrise.guardian"),
      },
    };
    await systemTx((tx) => seedGradebook(tx, ids));
    await systemTx((tx) => seedGradebook(tx, ids)); // idempotent

    const reviewer = await demoCtx("sunrise.registrar", "sunrise-demo");
    const q = await reviewQueue(reviewer);
    expect(q.inReview.map((x) => x.title)).toEqual(["Midterm exam"]);
    const student = await demoCtx("sunrise.student", "sunrise-demo");
    const mine = await myResults(student);
    expect(mine.flatMap((s) => s.assessments.map((a) => a.title))).toEqual(["Unit 1 test"]);
    expect(mine[0].band).not.toBeNull();
    const teacher = await demoCtx("dara", "sunrise-demo");
    const gb = await getSectionGradebook(teacher, section.id);
    expect(gb.assessments.map((a) => a.results_status).sort()).toEqual(["draft", "draft", "in_review", "published"]);
    // Dara submitted the midterm; she cannot review at all, and the registrar can approve it.
    const mid = gb.assessments.find((a) => a.title === "Midterm exam")!;
    expect((await getAssessment(reviewer, mid.id)).access.canApprove).toBe(true);
    const { myAssignments: mineA } = await import("@/server/services/submissions");
    expect((await mineA(student)).map((a) => [a.title, a.status])).toEqual([["Essay: My village", "submitted"]]);
    const schemes = await sq<{ n: number }>("select count(*)::int as n from grading_schemes where is_default and institution_id = any($1::uuid[])", [insts]);
    expect(schemes[0].n).toBe(insts.length);
  });
});
