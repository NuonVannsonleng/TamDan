// SYNTHETIC DEMO DATA (local development and tests only): registration and competencies.
//
// University demo (mekong-demo): an open add/drop window for the current semester (opened
// yesterday 08:00, adding closes in 14 days, dropping in 21 days, 3–18 credits), credits on the
// demo courses, three extra courses with one section each that learners can add, and one
// prerequisite (ENG201 requires ENG101 with at least 50 %), so the learner page shows both
// addable sections and a section blocked by a prerequisite.
//
// Vocational demo (riverside-demo): a five-item competency framework for the "Electrical
// installation" trade and a few recorded judgements (including a correction kept as history).
//
// Everything else is looked up by the demo's fixed codes (course codes, employee numbers,
// student numbers), so the function only needs the two institution ids. Rows are written with the
// institution id explicitly: `tx` may be a privileged transaction (systemTx) or, when called once
// per institution, that institution's tenant transaction. Re-running is a no-op per institution.
import type { Queryable } from "../db";
import { many, one } from "../db";
import { addDays } from "@/lib/dates";
import { zonedLocalToDate } from "../services/registration";

export interface SeedRegistrationIds {
  /** The institution's local date (YYYY-MM-DD) the demo is built for. */
  today: string;
  /** mekong-demo institution id (university). Omit to skip the registration part. */
  mekongInstitutionId?: string;
  /** riverside-demo institution id (vocational). Omit to skip the competencies part. */
  riversideInstitutionId?: string;
}

export async function seedRegistration(tx: Queryable, ids: SeedRegistrationIds): Promise<void> {
  if (ids.mekongInstitutionId) await seedMekongRegistration(tx, ids.mekongInstitutionId, ids.today);
  if (ids.riversideInstitutionId) await seedRiversideCompetencies(tx, ids.riversideInstitutionId, ids.today);
}

async function seedMekongRegistration(tx: Queryable, inst: string, today: string) {
  const tz = (await one<{ timezone: string }>(tx, "select timezone from institutions where id=$1", [inst]))?.timezone ?? "Asia/Phnom_Penh";
  const eng = await one<{ id: string; program_id: string | null }>(tx, "select id, program_id from courses where institution_id=$1 and code='ENG101'", [inst]);
  const math = await one<{ id: string }>(tx, "select id from courses where institution_id=$1 and code='MATH101'", [inst]);
  if (!eng || !math) throw new Error("seedRegistration: mekong-demo courses ENG101/MATH101 not found");
  const engA = await one<{ period_id: string; campus_id: string }>(tx, "select period_id, campus_id from sections where institution_id=$1 and course_id=$2 and period_id is not null order by name limit 1", [
    inst,
    eng.id,
  ]);
  if (!engA) throw new Error("seedRegistration: mekong-demo ENG101 section not found");
  const { period_id: periodId, campus_id: campusId } = engA;
  if (await one(tx, "select 1 from registration_windows where institution_id=$1 and period_id=$2", [inst, periodId])) return;

  // Credits on the existing demo courses (3 each).
  await tx.query("update courses set credits = coalesce(credits, 3) where institution_id=$1 and id = any($2::uuid[])", [inst, [eng.id, math.id]]);

  const lecturer = async (num: string) => (await one<{ person_id: string }>(tx, "select person_id from employee_profiles where institution_id=$1 and employee_number=$2", [inst, num]))?.person_id ?? null;
  const piseth = await lecturer("E-002");
  const leakena = await lecturer("E-003");
  const period = (await one<{ start_date: string; end_date: string }>(tx, "select start_date, end_date from academic_periods where id=$1", [periodId]))!;

  // Extra courses, each with one section. Times avoid the existing sections (08:00, 10:00 and
  // 13:00 daily) except KH101, which overlaps ENG101 Section B (a clash for learners in it).
  const extra = [
    { code: "IT101", name: "Introduction to Computing", credits: 3, section: "IT101 Section A", days: [1, 3, 5], start: "15:00", end: "16:30", teacher: leakena, capacity: 25 },
    { code: "KH101", name: "Khmer Studies", credits: 2, section: "KH101 Section A", days: [2, 4], start: "10:30", end: "11:30", teacher: leakena, capacity: 20 },
    { code: "ENG201", name: "English 201", credits: 3, section: "ENG201 Section A", days: [2, 4], start: "15:00", end: "16:30", teacher: piseth, capacity: 25 },
  ];
  const courseIds: Record<string, string> = {};
  for (const x of extra) {
    const c = await one<{ id: string }>(tx, "insert into courses (institution_id, program_id, code, name, credits) values ($1,$2,$3,$4,$5) returning id", [
      inst,
      x.code.startsWith("ENG") ? eng.program_id : null,
      x.code,
      x.name,
      x.credits,
    ]);
    courseIds[x.code] = c!.id;
    const s = await one<{ id: string }>(
      tx,
      "insert into sections (institution_id, campus_id, period_id, course_id, program_id, name, kind, capacity) values ($1,$2,$3,$4,$5,$6,'section',$7) returning id",
      [inst, campusId, periodId, c!.id, x.code.startsWith("ENG") ? eng.program_id : null, x.section, x.capacity],
    );
    for (const weekday of x.days)
      await tx.query("insert into meeting_rules (institution_id, section_id, weekday, start_time, end_time, valid_from) values ($1,$2,$3,$4,$5,$6)", [
        inst,
        s!.id,
        weekday,
        x.start,
        x.end,
        today,
      ]);
    if (x.teacher)
      await tx.query("insert into teaching_assignments (institution_id, section_id, person_id, role, start_date) values ($1,$2,$3,'lead',$4)", [
        inst,
        s!.id,
        x.teacher,
        period.start_date > today ? period.start_date : today,
      ]);
  }
  await tx.query("insert into course_prerequisites (institution_id, course_id, requires_course_id, min_percent) values ($1,$2,$3,50)", [inst, courseIds.ENG201, eng.id]);

  // Window: opened yesterday 08:00, adding until 14 days from now, dropping until 21 days, 3–18 credits.
  const opens = zonedLocalToDate(`${addDays(today, -1)}T08:00`, tz);
  const addCloses = zonedLocalToDate(`${addDays(today, 14)}T23:59`, tz);
  const dropCloses = zonedLocalToDate(`${addDays(today, 21)}T23:59`, tz);
  await tx.query(
    "insert into registration_windows (institution_id, period_id, opens_at, add_closes_at, drop_closes_at, min_credits, max_credits) values ($1,$2,$3,$4,$5,3,18)",
    [inst, periodId, opens, addCloses, dropCloses],
  );
}

const FRAMEWORK = [
  { code: "ELEC-01", title: "Apply workplace safety and lock-out procedures", description: "Isolates supply, locks out and verifies dead before work." },
  { code: "ELEC-02", title: "Use hand and power tools safely", description: "Selects, inspects and uses tools for cutting, stripping and fixing." },
  { code: "ELEC-03", title: "Install domestic lighting circuits", description: "Wires a one-way and a two-way lighting circuit to the drawing." },
  { code: "ELEC-04", title: "Install power outlets and switches", description: "Mounts and terminates socket outlets on a radial circuit." },
  { code: "ELEC-05", title: "Test and inspect a domestic installation", description: "Performs continuity, insulation and polarity tests and records results." },
];

async function seedRiversideCompetencies(tx: Queryable, inst: string, today: string) {
  const trade = await one<{ id: string }>(tx, "select id from programs where institution_id=$1 and code='ELEC'", [inst]);
  if (!trade) throw new Error("seedRegistration: riverside-demo trade ELEC not found");
  if (await one(tx, "select 1 from competencies where institution_id=$1 and program_id=$2", [inst, trade.id])) return;
  const comp: string[] = [];
  for (const [i, c] of FRAMEWORK.entries()) {
    const r = await one<{ id: string }>(tx, "insert into competencies (institution_id, program_id, code, title, description, sort) values ($1,$2,$3,$4,$5,$6) returning id", [
      inst,
      trade.id,
      c.code,
      c.title,
      c.description,
      (i + 1) * 10,
    ]);
    comp.push(r!.id);
  }
  const cohort = await one<{ id: string }>(tx, "select id from sections where institution_id=$1 and program_id=$2 and archived_at is null order by created_at limit 1", [inst, trade.id]);
  if (!cohort) return;
  // The trainer's login records the judgements (falls back to the institution owner).
  const assessor =
    (await one<{ user_id: string }>(tx, "select p.user_id from employee_profiles ep join people p on p.id = ep.person_id where ep.institution_id=$1 and ep.employee_number='E-001' and p.user_id is not null", [inst]))?.user_id ??
    (await one<{ user_id: string }>(tx, "select m.user_id from memberships m join role_grants g on g.membership_id = m.id where m.institution_id=$1 and g.role='owner' limit 1", [inst]))?.user_id;
  if (!assessor) return;
  const trainees = await many<{ person_id: string; student_number: string; start_date: string }>(
    tx,
    `select sp.person_id, sp.student_number, e.start_date from student_profiles sp join enrollments e on e.person_id = sp.person_id and e.section_id = $2
      where sp.institution_id=$1 order by sp.student_number`,
    [inst, cohort.id],
  );
  const by = new Map(trainees.map((t) => [t.student_number, t]));
  const judgements: [string, number, "competent" | "not_yet_competent", number, string][] = [
    // [student number, competency index, outcome, days ago, evidence]
    ["T-001", 0, "not_yet_competent", 14, "Skipped the verify-dead step during the practical."],
    ["T-001", 0, "competent", 7, "Re-assessed: full lock-out sequence observed."],
    ["T-001", 1, "competent", 5, "Tool inspection checklist completed correctly."],
    ["T-002", 0, "competent", 10, "Lock-out procedure observed on the training board."],
    ["T-002", 1, "competent", 6, "Safe use of stripper and drill observed."],
    ["T-002", 2, "not_yet_competent", 2, "Two-way switching wired incorrectly; repeat next week."],
    ["T-003", 0, "not_yet_competent", 3, "Needs another attempt at isolation and verification."],
  ];
  let seq = 0;
  for (const [num, idx, outcome, ago, evidence] of judgements) {
    const t = by.get(num);
    if (!t) continue;
    const on = addDays(today, -ago);
    if (on < t.start_date) continue;
    // Spread created_at so the history order matches the assessment order.
    await tx.query(
      `insert into competency_assessments (institution_id, competency_id, person_id, section_id, outcome, evidence, assessed_on, assessed_by, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8, now() - make_interval(secs => $9))`,
      [inst, comp[idx], t.person_id, cohort.id, outcome, evidence, on, assessor, 1000 - seq++],
    );
  }
}
