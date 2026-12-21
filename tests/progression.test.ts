// Phase 2 milestone 3: final course results, report cards, GPA/credits, transcripts and promotion.
// Spec outcome: "A registrar advances a cohort without losing history."
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import type { UserRow } from "@/server/services/accounts";
import type { WorkspaceCtx } from "@/server/access/context";
import { systemQuery, systemTx } from "@/server/db";
import { seedProgression } from "@/server/dev/seed-progression";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createPeriod, createCourse, createSection, createProgram } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink, listEnrollments } from "@/server/services/students";
import { listCampuses, addCampus } from "@/server/services/campuses";
import { personAttendance } from "@/server/services/attendance";
import {
  previewFinalize,
  finalizeSection,
  sectionResults,
  addManualResult,
  withdrawResult,
  generateReportCard,
  generateSectionReportCards,
  getReportCard,
  publishReportCard,
  withdrawReportCard,
  publishedReportCards,
  getTranscript,
  createPromotionRun,
  getPromotionRun,
  saveDecisions,
  applyPromotionRun,
  listProgressionSections,
  listReportCards,
} from "@/server/services/progression";

const TODAY = "2026-12-22";
const SLUG = "prog";

async function join(o: WorkspaceCtx, name: string, email: string, role: string, personId?: string, campusId?: string): Promise<UserRow> {
  const inv = await createInvitation(o, { email, role, personId: personId ?? null, campusId: campusId ?? null });
  const u = await makeUser(name, email);
  await acceptInvitation(u, tokenOf(inv.link));
  return u;
}

type Score = number | "absent" | "excused" | "missing" | null;

async function assess(instId: string, sectionId: string, title: string, max: number, weight: number, status: string, scores: Record<string, Score>) {
  const [a] = await systemQuery<{ id: string }>(
    "insert into assessments (institution_id, section_id, title, max_score, weight, results_status) values ($1,$2,$3,$4,$5,$6) returning id",
    [instId, sectionId, title, max, weight, status],
  );
  for (const [pid, s] of Object.entries(scores)) {
    await systemQuery("insert into assessment_results (institution_id, assessment_id, person_id, score, mark) values ($1,$2,$3,$4,$5)", [
      instId,
      a.id,
      pid,
      typeof s === "number" ? s : null,
      typeof s === "number" || s === null ? "graded" : s,
    ]);
  }
  return a.id;
}

describe("progression", () => {
  let o: WorkspaceCtx;
  let instId: string;
  let main: string, north: string;
  let sem1: string, sem2: string, next: string;
  let eng1: string, math1: string, eng2: string, cohort: string, year2: string, year1b: string, northSec: string;
  const s: Record<string, string> = {};
  const u: Record<string, UserRow> = {};
  let ownerUser: UserRow;

  beforeAll(async () => {
    await freshDb();
    ownerUser = await makeUser("Owner Prog");
    const inst = await makeInstitution(ownerUser, SLUG, "university");
    instId = inst.id;
    o = await ctxFor(ownerUser, SLUG, TODAY);
    main = (await listCampuses(o))[0].id;
    await addCampus(o, "North campus");
    north = (await listCampuses(o)).find((c) => c.name === "North campus")!.id;
    o = await ctxFor(ownerUser, SLUG, TODAY);

    sem1 = (await createPeriod(o, { name: "Semester 1", kind: "semester", startDate: "2026-01-16", endDate: "2026-07-31" })).id;
    sem2 = (await createPeriod(o, { name: "Semester 2", kind: "semester", startDate: "2026-08-01", endDate: "2027-01-15" })).id;
    next = (await createPeriod(o, { name: "Year 2 Semester 1", kind: "semester", startDate: "2027-01-16", endDate: "2027-07-31" })).id;
    const y1 = (await createProgram(o, { name: "Year 1", kind: "program" }))!.id;
    const y2 = (await createProgram(o, { name: "Year 2", kind: "program" }))!.id;
    const eng = (await createCourse(o, { name: "English 101", code: "ENG101", credits: 3 }))!.id;
    const math = (await createCourse(o, { name: "Mathematics 101", code: "MATH101", credits: 4 }))!.id;
    const eng201 = (await createCourse(o, { name: "English 201", code: "ENG201", credits: 3 }))!.id;
    eng1 = (await createSection(o, { name: "ENG101-A", kind: "section", campusId: main, periodId: sem1, courseId: eng })).id;
    math1 = (await createSection(o, { name: "MATH101-A", kind: "section", campusId: main, periodId: sem1, courseId: math })).id;
    eng2 = (await createSection(o, { name: "ENG201-A", kind: "section", campusId: main, periodId: sem2, courseId: eng201 })).id;
    cohort = (await createSection(o, { name: "Year 1 Cohort A", kind: "cohort", campusId: main, periodId: sem2, programId: y1 })).id;
    year2 = (await createSection(o, { name: "Year 2 Cohort A", kind: "cohort", campusId: main, periodId: next, programId: y2, capacity: 30 })).id;
    year1b = (await createSection(o, { name: "Year 1 Cohort B", kind: "cohort", campusId: main, periodId: next, programId: y1 })).id;
    northSec = (await createSection(o, { name: "North Cohort", kind: "cohort", campusId: north, periodId: sem2 })).id;

    for (const [k, n] of [["a", "Learner Alpha"], ["b", "Learner Bravo"], ["c", "Learner Charlie"]] as const) {
      s[k] = (await createStudent(o, { studentNumber: `P-${k}`, displayName: n, campusId: main, enrollmentDate: "2026-01-16" })).personId;
      await enroll(o, { personId: s[k], sectionId: eng1, startDate: "2026-01-16" });
      await enroll(o, { personId: s[k], sectionId: cohort, startDate: "2026-08-01" });
    }
    await enroll(o, { personId: s.b, sectionId: math1, startDate: "2026-01-16" });
    await enroll(o, { personId: s.a, sectionId: eng2, startDate: "2026-08-01" });
    await enroll(o, { personId: s.b, sectionId: eng2, startDate: "2026-08-01" });

    // The institution's own grading scheme (TamDan never assumes one).
    const [scheme] = await systemQuery<{ id: string }>("insert into grading_schemes (institution_id, name, pass_percent, is_default) values ($1,'Test scale',50,true) returning id", [instId]);
    for (const [label, min, pts, pass] of [["A", 80, 4, true], ["B", 65, 3, true], ["C", 50, 2, true], ["F", 0, 0, false]] as const) {
      await systemQuery("insert into grade_bands (institution_id, scheme_id, label, min_percent, grade_points, is_passing) values ($1,$2,$3,$4,$5,$6)", [instId, scheme.id, label, min, pts, pass]);
    }

    u.a = await join(o, "Learner Alpha", "alpha@example.test", "student", s.a);
    u.b = await join(o, "Learner Bravo", "bravo@example.test", "student", s.b);
    const g = await addGuardianLink(o, { studentPersonId: s.a, name: "Guardian Alpha", email: "galpha@example.test" });
    u.g = await join(o, "Guardian Alpha", "galpha@example.test", "guardian", g.guardianPersonId);
    u.reg = await join(o, "Registrar North", "regnorth@example.test", "registrar", undefined, north);
  });

  let a1: string;
  let a2: string;

  it("previews from published assessments only, with band, points and credits", async () => {
    a1 = await assess(instId, eng1, "Final exam", 100, 1, "published", { [s.a]: 90, [s.b]: 40 });
    a2 = await assess(instId, eng1, "Essay", 20, 1, "in_review", { [s.a]: 0, [s.b]: 20 });
    const p = await previewFinalize(o, eng1);
    expect(p.published).toBe(1);
    expect(p.unpublished).toBe(1);
    const by = Object.fromEntries(p.lines.map((l) => [l.personId, l]));
    expect([by[s.a].percent, by[s.a].band, by[s.a].gradePoints, by[s.a].passed, by[s.a].creditsAttempted, by[s.a].creditsEarned]).toEqual([90, "A", 4, true, 3, 3]);
    expect([by[s.b].percent, by[s.b].band, by[s.b].gradePoints, by[s.b].passed, by[s.b].creditsAttempted, by[s.b].creditsEarned]).toEqual([40, "F", 0, false, 3, 0]);
    expect(by[s.c].percent).toBeNull();
    expect(p.noResults).toBe(1);
    expect(p.toWrite).toBe(2);
  });

  it("finalizes, then re-finalizing supersedes and keeps the old row", async () => {
    const p = await previewFinalize(o, eng1);
    const r = await finalizeSection(o, { sectionId: eng1, fingerprint: p.fingerprint });
    expect(r).toEqual({ written: 2, unchanged: 0, skipped: 1 });
    // Nothing changed: no new rows.
    expect((await finalizeSection(o, { sectionId: eng1 })).written).toBe(0);
    const firstA = (await sectionResults(o, eng1)).find((x) => x.person_id === s.a)!;

    // The essay is published later: Alpha's mark changes (90 and 0 → 45, F).
    const stale = (await previewFinalize(o, eng1)).fingerprint;
    await systemQuery("update assessments set results_status='published' where id=$1", [a2]);
    await expectCode(finalizeSection(o, { sectionId: eng1, fingerprint: stale }), "conflict");
    const fresh = await previewFinalize(o, eng1);
    expect(fresh.lines.find((l) => l.personId === s.a)!.percent).toBe(45);
    // Bravo: 40% and 100% → 70%, B.
    expect(fresh.lines.find((l) => l.personId === s.b)!.band).toBe("B");
    expect((await finalizeSection(o, { sectionId: eng1, fingerprint: fresh.fingerprint })).written).toBe(2);
    const rows = (await sectionResults(o, eng1)).filter((x) => x.person_id === s.a);
    expect(rows).toHaveLength(2);
    const cur = rows.find((x) => x.status === "final")!;
    const old = rows.find((x) => x.id === firstA.id)!;
    expect(old.status).toBe("superseded");
    expect(old.percent).toBe(90);
    expect(cur.supersedes_id).toBe(firstA.id);
    expect([cur.percent, cur.band_label, cur.passed, cur.credits_earned]).toEqual([45, "F", false, 0]);
  });

  it("manual entries need a note; withdrawals keep the row", async () => {
    await expectCode(addManualResult(o, { personId: s.c, source: "transfer", title: "Transfer: Academic Writing", creditsAttempted: 3, passed: "yes", note: "" }), "validation");
    const m = await addManualResult(o, { personId: s.c, source: "transfer", title: "Transfer: Academic Writing", creditsAttempted: 3, passed: "yes", note: "Recognised from previous college (synthetic)" });
    await expectCode(withdrawResult(o, { resultId: m.id, reason: " " }), "validation");
    // Recalculating a section never replaces a registrar's manual entry for it.
    const fix = await addManualResult(o, { personId: s.b, sectionId: eng1, source: "manual", title: "ENG101 English 101", percent: 77, note: "Corrected after an appeal (synthetic)" });
    await finalizeSection(o, { sectionId: eng1 });
    const [kept] = await systemQuery<{ status: string; percent: string }>("select status, percent from course_results where id=$1", [fix.id]);
    expect([kept.status, Number(kept.percent)]).toEqual(["final", 77]);
    await withdrawResult(o, { resultId: fix.id, reason: "End of check" });
    await finalizeSection(o, { sectionId: eng1 }); // back to the gradebook result
    await withdrawResult(o, { resultId: m.id, reason: "Entered for the wrong learner" });
    const [row] = await systemQuery<{ status: string }>("select status from course_results where id=$1", [m.id]);
    expect(row.status).toBe("withdrawn");
    await expectCode(withdrawResult(o, { resultId: m.id, reason: "again" }), "conflict");
  });

  let cardA: string;

  it("report cards: drafts hidden from learners, published cards frozen, withdraw then regenerate", async () => {
    cardA = (await generateReportCard(o, { personId: s.a, periodId: sem1, comment: "Keep practising essays." })).id;
    const la = await ctxFor(u.a, SLUG, TODAY);
    const lb = await ctxFor(u.b, SLUG, TODAY);
    await expectCode(getReportCard(la, cardA), "not_found");
    expect(await publishedReportCards(la, s.a)).toEqual([]);
    const draft = await getReportCard(o, cardA);
    expect(draft.snapshot.lines.map((l) => [l.title, l.percent, l.band])).toEqual([["ENG101 English 101", 45, "F"]]);
    expect(draft.snapshot.gpa).toBe(0);
    expect(draft.snapshot.creditsAttempted).toBe(3);
    await publishReportCard(o, { id: cardA, version: draft.version });
    const seen = await getReportCard(la, cardA);
    expect(seen.status).toBe("published");
    expect((await publishedReportCards(la, s.a)).map((c) => c.id)).toEqual([cardA]);
    // Another learner cannot open it, even with the id.
    await expectCode(getReportCard(lb, cardA), "not_found");
    await expectCode(publishedReportCards(lb, s.a), "not_found");

    // Results change later: the published card does not.
    await systemQuery("update assessment_results set score=20 where assessment_id=$1 and person_id=$2", [a2, s.a]);
    await finalizeSection(o, { sectionId: eng1 });
    const after = await getReportCard(la, cardA);
    expect(after.snapshot.lines[0].percent).toBe(45);
    expect(after.snapshot).toEqual(seen.snapshot);
    await expectCode(generateReportCard(o, { personId: s.a, periodId: sem1 }), "conflict");

    await expectCode(withdrawReportCard(o, { id: cardA, reason: "" }), "validation");
    await withdrawReportCard(o, { id: cardA, reason: "Results corrected after review" });
    await expectCode(getReportCard(la, cardA), "not_found");
    const again = await generateReportCard(o, { personId: s.a, periodId: sem1 });
    expect(again.id).not.toBe(cardA);
    expect((await getReportCard(o, again.id)).snapshot.lines[0].percent).toBe(95);
  });

  it("bulk-generates for a section and skips published cards", async () => {
    const r = await generateSectionReportCards(o, { sectionId: eng1, periodId: sem1 });
    // Alpha already has a draft (updated); Bravo and Charlie get new drafts.
    expect(r).toEqual({ created: 2, updated: 1, skipped: 0 });
    expect((await listReportCards(o, { periodId: sem1, status: "draft" })).length).toBe(3);
  });

  it("guardian sees results only with the results permission", async () => {
    const g = await ctxFor(u.g, SLUG, TODAY);
    expect((await getTranscript(g, s.a)).learner.studentNumber).toBe("P-a");
    await expectCode(getTranscript(g, s.b), "not_found");
    await systemQuery("update guardian_links set can_view_results=false where student_person_id=$1", [s.a]);
    const g2 = await ctxFor(u.g, SLUG, TODAY);
    await expectCode(getTranscript(g2, s.a), "not_found");
    await expectCode(publishedReportCards(g2, s.a), "not_found");
    await systemQuery("update guardian_links set can_view_results=true where student_person_id=$1", [s.a]);
  });

  it("GPA and credits accumulate across two periods", async () => {
    // Bravo: sem 1 ENG101 70% B (3 pts × 3 cr), MATH101 85% A (4 pts × 4 cr); sem 2 ENG201 55% C (2 pts × 3 cr).
    await assess(instId, math1, "Exam", 100, 1, "published", { [s.b]: 85 });
    await finalizeSection(o, { sectionId: math1 });
    await assess(instId, eng2, "Exam", 100, 1, "published", { [s.b]: 55, [s.a]: 30 });
    await finalizeSection(o, { sectionId: eng2 });
    const lb = await ctxFor(u.b, SLUG, TODAY);
    const t = await getTranscript(lb, s.b);
    const p1 = t.periods.find((p) => p.periodId === sem1)!;
    const p2 = t.periods.find((p) => p.periodId === sem2)!;
    expect([p1.gpa, p1.creditsAttempted, p1.creditsEarned]).toEqual([3.57, 7, 7]); // (9+16)/7
    expect([p2.gpa, p2.creditsAttempted, p2.creditsEarned]).toEqual([2, 3, 3]);
    expect(t.cumulative).toEqual({ gpa: 3.1, creditsAttempted: 10, creditsEarned: 10 }); // 31/10
    // A learner cannot open someone else's transcript.
    await expectCode(getTranscript(lb, s.a), "not_found");
  });

  it("campus-scoped registrar cannot touch another campus", async () => {
    const r = await ctxFor(u.reg, SLUG, TODAY);
    expect((await listProgressionSections(r)).map((x) => x.id)).toEqual([northSec]);
    await expectCode(previewFinalize(r, eng1), "forbidden");
    await expectCode(createPromotionRun(r, { fromSectionId: cohort, effectiveDate: "2027-01-16" }), "forbidden");
    await expectCode(getTranscript(r, s.a), "not_found");
  });

  let runId: string;

  it("acceptance: a registrar advances a cohort without losing history", async () => {
    // A submitted attendance register in the cohort before promotion.
    const [sess] = await systemQuery<{ id: string }>(
      "insert into class_sessions (institution_id, section_id, date, start_time, end_time) values ($1,$2,'2026-12-01','08:00','09:00') returning id",
      [instId, cohort],
    );
    const [reg] = await systemQuery<{ id: string }>("insert into attendance_registers (institution_id, session_id, status, submitted_at) values ($1,$2,'submitted',now()) returning id", [instId, sess.id]);
    for (const k of ["a", "b", "c"]) await systemQuery("insert into attendance_entries (institution_id, register_id, person_id, status) values ($1,$2,$3,'present')", [instId, reg.id, s[k]]);

    // Suggested decisions: Bravo passed everything in sem 2 → promote; Alpha failed ENG201 → repeat; Charlie has no result → hold.
    runId = (await createPromotionRun(o, { fromSectionId: cohort, effectiveDate: "2027-01-16", toPeriodId: next, promoteSectionId: year2, repeatSectionId: year1b })).id;
    await expectCode(createPromotionRun(o, { fromSectionId: cohort, effectiveDate: "2027-01-16" }), "conflict");
    let view = await getPromotionRun(o, runId);
    const dec = Object.fromEntries(view.decisions.map((d) => [d.person_id, d]));
    expect(dec[s.a].decision).toBe("repeat");
    expect(dec[s.a].target_section_id).toBe(year1b);
    expect(dec[s.b].decision).toBe("promote");
    expect(dec[s.b].target_section_id).toBe(year2);
    expect(dec[s.b].target_program_id).not.toBeNull();
    expect(dec[s.c].decision).toBe("hold");

    // The registrar graduates Charlie instead (draft is saved, nothing applied yet).
    await saveDecisions(o, { runId, decisions: [{ personId: s.c, decision: "graduate" }] });
    view = await getPromotionRun(o, runId);
    expect(view.decisions.find((d) => d.person_id === s.c)!.decision).toBe("graduate");
    expect((await systemQuery("select 1 from enrollments where section_id=$1", [year2])).length).toBe(0);

    const res = await applyPromotionRun(o, { runId });
    expect([res.promoted, res.repeated, res.graduated, res.held]).toEqual([1, 1, 1, 0]);
    await expectCode(applyPromotionRun(o, { runId }), "conflict");
    await expectCode(saveDecisions(o, { runId, decisions: [{ personId: s.c, decision: "hold" }] }), "conflict");

    // Old cohort enrollments still exist, closed the day before.
    const old = await systemQuery<{ person_id: string; end_date: string; status: string }>("select person_id, end_date, status from enrollments where section_id=$1", [cohort]);
    expect(old).toHaveLength(3);
    expect(old.every((e) => e.end_date === "2027-01-15")).toBe(true);
    expect(old.find((e) => e.person_id === s.c)!.status).toBe("graduated");
    expect(old.find((e) => e.person_id === s.b)!.status).toBe("completed");
    // New enrollments opened on the effective date.
    const nb = await systemQuery<{ start_date: string; end_date: string | null }>("select start_date, end_date from enrollments where section_id=$1 and person_id=$2", [year2, s.b]);
    expect(nb).toEqual([{ start_date: "2027-01-16", end_date: null }]);
    expect((await systemQuery("select 1 from enrollments where section_id=$1 and person_id=$2 and end_date is null", [year1b, s.a])).length).toBe(1);
    const [sc] = await systemQuery<{ status: string }>("select status from student_profiles where person_id=$1", [s.c]);
    expect(sc.status).toBe("graduated");
    const progs = await systemQuery<{ status: string; end_date: string | null }>("select status, end_date from program_enrollments where person_id=$1", [s.b]);
    expect(progs).toEqual([{ status: "active", end_date: null }]);
    const decs = await systemQuery<{ from_enrollment_id: string | null; to_enrollment_id: string | null }>("select from_enrollment_id, to_enrollment_id from promotion_decisions where run_id=$1 and person_id=$2", [runId, s.b]);
    expect(decs[0].from_enrollment_id).not.toBeNull();
    expect(decs[0].to_enrollment_id).not.toBeNull();

    // History is still readable: enrollments, attendance and results.
    const later = await ctxFor(ownerUser, SLUG, "2027-01-20");
    const hist = await listEnrollments(later, s.b);
    expect(hist.map((h) => h.section_name)).toEqual(expect.arrayContaining(["Year 1 Cohort A", "Year 2 Cohort A", "ENG101-A"]));
    const att = await personAttendance(later, s.b);
    expect(att.rows.some((r) => r.date === "2026-12-01" && r.status === "present")).toBe(true);
    const tr = await getTranscript(later, s.b);
    expect(tr.cumulative.creditsAttempted).toBe(10);
    const auditRow = await systemQuery("select 1 from audit_events where action='promotion.applied' and target_id=$1", [runId]);
    expect(auditRow).toHaveLength(1);
  });

  it("module off denies every operation", async () => {
    await systemQuery(`update institutions set modules = modules || '{"gradebook": false}'::jsonb where id=$1`, [instId]);
    const off = await ctxFor(ownerUser, SLUG, TODAY);
    await expectCode(previewFinalize(off, eng1), "forbidden");
    await expectCode(getTranscript(off, s.b), "forbidden");
    await expectCode(listProgressionSections(off), "forbidden");
    await systemQuery(`update institutions set modules = modules || '{"gradebook": true}'::jsonb where id=$1`, [instId]);
  });

  it("a second institution cannot reach these records", async () => {
    const other = await makeUser("Owner Other");
    await makeInstitution(other, "prog-other", "university");
    const x = await ctxFor(other, "prog-other", TODAY);
    await expectCode(previewFinalize(x, eng1), "not_found");
    await expectCode(getTranscript(x, s.b), "not_found");
    await expectCode(getReportCard(x, cardA), "not_found");
    await expectCode(getPromotionRun(x, runId), "not_found");
    await expectCode(applyPromotionRun(x, { runId }), "not_found");
    await expectCode(generateReportCard(x, { personId: s.b, periodId: sem1 }), "not_found");
    expect(await listReportCards(x)).toEqual([]);
  });

  it("demo seed creates a closed semester with a transcript and a published card", async () => {
    const owner = await makeUser("Owner Seed");
    const uni = await makeInstitution(owner, "prog-seed", "university");
    const sc = await makeInstitution(owner, "prog-seed-school", "school");
    const so = await ctxFor(owner, "prog-seed", TODAY);
    const campus = (await listCampuses(so))[0].id;
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) ids.push((await createStudent(so, { studentNumber: `D-${i}`, displayName: `Demo ${i}`, campusId: campus })).personId);
    const schoolCampus = (await listCampuses(await ctxFor(owner, "prog-seed-school", TODAY)))[0].id;
    const input = {
      university: { institutionId: uni.id, campusId: campus, studentIds: ids, currentSemesterStart: "2026-08-01" },
      school: { institutionId: sc.id, campusId: schoolCampus, yearEndDate: "2027-07-31" },
    };
    await systemTx((tx) => seedProgression(tx, input));
    await systemTx((tx) => seedProgression(tx, input)); // idempotent
    const tr = await getTranscript(await ctxFor(owner, "prog-seed", TODAY), ids[0]);
    expect(tr.periods).toHaveLength(1);
    expect(tr.periods[0].results).toHaveLength(3);
    expect(tr.cumulative.gpa).not.toBeNull();
    expect(tr.cumulative.creditsAttempted).toBe(8);
    const cards = await publishedReportCards(await ctxFor(owner, "prog-seed", TODAY), ids[0]);
    expect(cards).toHaveLength(1);
    const sections = await systemQuery("select 1 from sections where institution_id=$1 and name='Grade 8A'", [sc.id]);
    expect(sections).toHaveLength(1);
  });
});
