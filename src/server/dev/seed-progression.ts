// Demo data for phase 2 progression (synthetic only).
// University: a previous, closed semester with published final exams and final course results for
// the demo students, so a transcript with GPA and credits exists, plus one published report card.
// School: a planned next school year with a Grade 8A homeroom so a registrar can try promoting
// Grade 7A. No promotion is applied.
//
// Run with a system (non-RLS) connection: rows for two institutions are written with explicit
// institution ids. Safe to run twice (skips when the previous semester already exists).
import { many, one, type Queryable } from "../db";
import { bandFor, gpa, isPass, round2, sumCredits, weightedPercent, type Band } from "@/lib/grading";
import { addDays } from "@/lib/dates";

export interface SeedProgressionIds {
  university: {
    institutionId: string;
    campusId: string;
    /** Demo students in order (S-001 first). */
    studentIds: string[];
    /** Programme the previous-semester courses belong to (optional). */
    programId?: string | null;
    /** First day of the current semester; the previous semester ends the day before. */
    currentSemesterStart: string;
    /** Registrar's user id, recorded as the finalizer (optional). */
    registrarUserId?: string | null;
  };
  school?: {
    institutionId: string;
    campusId: string;
    /** Last day of the current school year (e.g. "2027-07-31"). */
    yearEndDate: string;
  };
}

const SCORES = [91, 78, 66, 84, 58, 72, 88, 49, 69, 95];

function previousSemester(currentStart: string) {
  const end = addDays(currentStart, -1);
  const y = Number(end.slice(0, 4));
  const md = end.slice(5);
  // Mirrors the demo calendar: Semester 1 runs Aug–mid Jan, Semester 2 mid Jan–Jul.
  if (md >= "07-01") return { name: `Semester 2 ${y} (demo history)`, startDate: `${y}-01-16`, endDate: end };
  return { name: `Semester 1 ${y - 1}–${y} (demo history)`, startDate: `${y - 1}-08-01`, endDate: end };
}

async function bandsFor(tx: Queryable, institutionId: string): Promise<{ passPercent: number; bands: Band[] }> {
  let scheme = await one<{ id: string; pass_percent: string }>(
    tx,
    "select id, pass_percent from grading_schemes where institution_id=$1 and is_default and archived_at is null limit 1",
    [institutionId],
  );
  if (!scheme) {
    // Clearly synthetic demo scale; institutions configure their own.
    scheme = await one<{ id: string; pass_percent: string }>(
      tx,
      "insert into grading_schemes (institution_id, name, pass_percent, is_default) values ($1,'Demo scale (synthetic)',50,true) returning id, pass_percent",
      [institutionId],
    );
    for (const [label, min, pts, pass] of [
      ["A", 85, 4, true],
      ["B", 70, 3, true],
      ["C", 55, 2, true],
      ["D", 50, 1, true],
      ["F", 0, 0, false],
    ] as const) {
      await tx.query("insert into grade_bands (institution_id, scheme_id, label, min_percent, grade_points, is_passing) values ($1,$2,$3,$4,$5,$6)", [
        institutionId,
        scheme!.id,
        label,
        min,
        pts,
        pass,
      ]);
    }
  }
  const rows = await many<{ label: string; min_percent: string; grade_points: string | null; is_passing: boolean }>(
    tx,
    "select label, min_percent, grade_points, is_passing from grade_bands where scheme_id=$1",
    [scheme!.id],
  );
  return {
    passPercent: Number(scheme!.pass_percent),
    bands: rows.map((b) => ({ label: b.label, minPercent: Number(b.min_percent), gradePoints: b.grade_points === null ? null : Number(b.grade_points), isPassing: b.is_passing })),
  };
}

export async function seedProgression(tx: Queryable, ids: SeedProgressionIds): Promise<void> {
  await seedUniversity(tx, ids.university);
  if (ids.school) await seedSchool(tx, ids.school);
}

async function seedUniversity(tx: Queryable, u: SeedProgressionIds["university"]) {
  const inst = u.institutionId;
  const prev = previousSemester(u.currentSemesterStart);
  if (await one(tx, "select 1 from academic_periods where institution_id=$1 and name=$2", [inst, prev.name])) return;
  const scheme = await bandsFor(tx, inst);
  const period = (await one<{ id: string }>(
    tx,
    "insert into academic_periods (institution_id, name, kind, start_date, end_date, status) values ($1,$2,'semester',$3,$4,'closed') returning id",
    [inst, prev.name, prev.startDate, prev.endDate],
  ))!.id;
  const courses = [
    { code: "ENG100", name: "Academic Writing", credits: 3 },
    { code: "STAT100", name: "Introduction to Statistics", credits: 3 },
    { code: "KHM100", name: "Khmer Studies", credits: 2 },
  ];
  const students = u.studentIds.slice(0, 6);
  for (const [ci, c] of courses.entries()) {
    const course = (await one<{ id: string }>(tx, "insert into courses (institution_id, program_id, code, name, credits) values ($1,$2,$3,$4,$5) returning id", [
      inst,
      u.programId ?? null,
      c.code,
      c.name,
      c.credits,
    ]))!.id;
    const section = (await one<{ id: string }>(
      tx,
      "insert into sections (institution_id, campus_id, period_id, program_id, course_id, name, kind, capacity) values ($1,$2,$3,$4,$5,$6,'section',30) returning id",
      [inst, u.campusId, period, u.programId ?? null, course, `${c.code} Section A`],
    ))!.id;
    const exam = (await one<{ id: string }>(
      tx,
      `insert into assessments (institution_id, section_id, period_id, title, kind, max_score, weight, assessment_date, results_status, published_by, published_at)
       values ($1,$2,$3,'Final exam (demo)','exam',100,1,$4,'published',$5,now()) returning id`,
      [inst, section, period, addDays(prev.endDate, -14), u.registrarUserId ?? null],
    ))!.id;
    for (const [si, pid] of students.entries()) {
      await tx.query(
        "insert into enrollments (institution_id, person_id, section_id, start_date, end_date, status, end_reason) values ($1,$2,$3,$4,$5,'completed','period_closed')",
        [inst, pid, section, prev.startDate, prev.endDate],
      );
      const score = SCORES[(si * 3 + ci * 4) % SCORES.length];
      await tx.query("insert into assessment_results (institution_id, assessment_id, person_id, score, mark, entered_by) values ($1,$2,$3,$4,'graded',$5)", [
        inst,
        exam,
        pid,
        score,
        u.registrarUserId ?? null,
      ]);
      const percent = weightedPercent([{ score, maxScore: 100, weight: 1, mark: "graded" }]);
      const band = bandFor(percent, scheme.bands);
      const passed = isPass(percent, scheme.passPercent, scheme.bands);
      await tx.query(
        `insert into course_results (institution_id, person_id, section_id, course_id, period_id, title, percent, band_label, grade_points,
            credits_attempted, credits_earned, passed, source, status, finalized_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'computed','final',$13)`,
        [inst, pid, section, course, period, `${c.code} ${c.name}`, percent, band?.label ?? null, band?.gradePoints ?? null, c.credits, passed ? c.credits : 0, passed, u.registrarUserId ?? null],
      );
    }
  }
  // Learners in the history semester joined then.
  await tx.query("update student_profiles set enrollment_date=$3 where institution_id=$1 and person_id = any($2::uuid[]) and enrollment_date > $3", [inst, students, prev.startDate]);

  // One published report card (S-001) so the learner and guardian portals show a card.
  const first = students[0];
  if (!first) return;
  const learner = await one<{ display_name: string; local_name: string | null; student_number: string }>(
    tx,
    "select p.display_name, p.local_name, sp.student_number from people p join student_profiles sp on sp.person_id=p.id and sp.institution_id=p.institution_id where p.id=$1 and p.institution_id=$2",
    [first, inst],
  );
  const instName = (await one<{ name: string }>(tx, "select name from institutions where id=$1", [inst]))!.name;
  const results = await many<{ title: string; percent: string; band_label: string | null; grade_points: string | null; credits_attempted: string; credits_earned: string; passed: boolean }>(
    tx,
    "select title, percent, band_label, grade_points, credits_attempted, credits_earned, passed from course_results where institution_id=$1 and person_id=$2 and period_id=$3 and status='final' order by title",
    [inst, first, period],
  );
  const lines = results.map((r) => ({
    title: r.title,
    percent: Number(r.percent),
    band: r.band_label,
    points: r.grade_points === null ? null : Number(r.grade_points),
    creditsAttempted: Number(r.credits_attempted),
    creditsEarned: Number(r.credits_earned),
    passed: r.passed,
    source: "computed",
  }));
  const credit = lines.map((l) => ({ gradePoints: l.points, creditsAttempted: l.creditsAttempted, creditsEarned: l.creditsEarned }));
  const snapshot = {
    institution: instName,
    learner: { name: learner!.display_name, localName: learner!.local_name, studentNumber: learner!.student_number },
    period: { id: period, name: prev.name, kind: "semester", startDate: prev.startDate, endDate: prev.endDate },
    lines,
    attendance: { present: 0, late: 0, absent: 0, excused: 0, attended: 0, eligible: 0, rate: null },
    gpa: gpa(credit),
    creditsAttempted: sumCredits(credit, "creditsAttempted"),
    creditsEarned: sumCredits(credit, "creditsEarned"),
    comment: "Synthetic demo comment: steady progress across the semester.",
    generatedOn: addDays(prev.endDate, 7),
  };
  await tx.query(
    `insert into report_cards (institution_id, person_id, period_id, status, snapshot, gpa, credits_earned, comment, generated_by, published_by, published_at)
     values ($1,$2,$3,'published',$4,$5,$6,$7,$8,$8,now())`,
    [inst, first, period, JSON.stringify(snapshot), snapshot.gpa === null ? null : round2(snapshot.gpa), snapshot.creditsEarned, snapshot.comment, u.registrarUserId ?? null],
  );
}

async function seedSchool(tx: Queryable, s: NonNullable<SeedProgressionIds["school"]>) {
  const inst = s.institutionId;
  const y = Number(s.yearEndDate.slice(0, 4));
  const name = `${y}–${y + 1}`;
  if (await one(tx, "select 1 from academic_periods where institution_id=$1 and name=$2", [inst, name])) return;
  const period = (await one<{ id: string }>(
    tx,
    "insert into academic_periods (institution_id, name, kind, start_date, end_date, status) values ($1,$2,'year',$3,$4,'planned') returning id",
    [inst, name, `${y}-09-01`, `${y + 1}-07-31`],
  ))!.id;
  const grade8 = (await one<{ id: string }>(tx, "insert into programs (institution_id, name, code, kind) values ($1,'Grade 8','G8','grade') returning id", [inst]))!.id;
  await tx.query(
    "insert into sections (institution_id, campus_id, period_id, program_id, name, kind, capacity) values ($1,$2,$3,$4,'Grade 8A','homeroom',40)",
    [inst, s.campusId, period, grade8],
  );
}
