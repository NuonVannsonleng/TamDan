// SYNTHETIC DEMO DATA for the gradebook and assignments (phase 2). Local development only.
// Called by the coordinator's demo seed after the phase 1 demo institutions exist. Runs plain SQL
// on the transaction it is given (rows carry institution_id explicitly, so it also works on a
// privileged/system transaction).
//
// What it adds:
//  - every demo institution: an EXAMPLE grading scale (clearly named as an example), as default;
//  - Sunrise Grade 7A (taught by Dara Demo):
//      "Unit 1 test"   published (submitted by Dara, approved and published by the registrar),
//      "Midterm exam"  in review (submitted by Dara, waiting for the registrar),
//      "Reading quiz"  draft with a few scores entered,
//      "Essay: My village" an assignment (due in 7 days, late work allowed) with one submission
//                      from Chanthy Demo (S-001) including a small text file.
import type { Queryable } from "../db";
import { addDays } from "@/lib/dates";
import { EXAMPLE_BANDS, EXAMPLE_PASS_PERCENT } from "../services/grading";

export interface GradebookSeedIds {
  /** The demo "today" (YYYY-MM-DD), as used by the main seed. */
  today: string;
  /** Every demo institution id: each gets the example scale as its default scheme. */
  institutionIds: string[];
  sunrise: {
    institutionId: string;
    /** Grade 7A homeroom section id. */
    sectionId: string;
    /** users.id of Dara Demo (teacher of Grade 7A): creates and submits results. */
    teacherUserId: string;
    /** users.id of Bopha Demo (registrar, grades.review): approves and publishes. */
    reviewerUserId: string;
    /** Grade 7A learner person ids in seed order; [0] is Chanthy Demo (S-001, has a student account). */
    learnerPersonIds: string[];
    /** users.id of Chanthy Demo (student account for learnerPersonIds[0]). */
    studentUserId: string;
    /** users.id of Sophea Demo (verified guardian of learnerPersonIds[0]); receives the results notice. */
    guardianUserId: string;
  };
}

const EXAMPLE_NAME = "Example scale (edit before use)";

async function q<T = Record<string, unknown>>(tx: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await tx.query<T>(sql, params)).rows;
}

async function event(tx: Queryable, inst: string, actor: string, action: string, targetId: string, details: Record<string, unknown> = {}) {
  await q(tx, "insert into audit_events (institution_id, actor_user_id, action, target_type, target_id, details) values ($1,$2,$3,'assessment',$4,$5)", [
    inst,
    actor,
    action,
    targetId,
    JSON.stringify(details),
  ]);
}

export async function seedGradebook(tx: Queryable, ids: GradebookSeedIds): Promise<void> {
  // 1. Example scale as the default scheme (skipped where an institution already has a default).
  for (const inst of ids.institutionIds) {
    const has = await q(tx, "select 1 from grading_schemes where institution_id=$1 and is_default and archived_at is null", [inst]);
    if (has.length) continue;
    const [s] = await q<{ id: string }>(tx, "insert into grading_schemes (institution_id, name, pass_percent, is_default) values ($1,$2,$3,true) returning id", [
      inst,
      EXAMPLE_NAME,
      EXAMPLE_PASS_PERCENT,
    ]);
    for (const b of EXAMPLE_BANDS)
      await q(tx, "insert into grade_bands (institution_id, scheme_id, label, min_percent, grade_points, is_passing) values ($1,$2,$3,$4,$5,$6)", [
        inst,
        s.id,
        b.label,
        b.minPercent,
        b.gradePoints,
        b.isPassing,
      ]);
  }

  const S = ids.sunrise;
  const inst = S.institutionId;
  if ((await q(tx, "select 1 from assessments where institution_id=$1 and section_id=$2", [inst, S.sectionId])).length) return; // already seeded
  const learners = S.learnerPersonIds;

  const create = async (title: string, kind: string, max: number, weight: number, date: string, extra: { accepts?: boolean; dueAt?: string; instructions?: string } = {}) => {
    const [a] = await q<{ id: string }>(
      tx,
      `insert into assessments (institution_id, section_id, title, kind, max_score, weight, assessment_date, instructions, accepts_submissions, due_at, allow_late, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9, case when $10::text is null then null else ($10::timestamp at time zone 'Asia/Phnom_Penh') end, true, $11) returning id`,
      [inst, S.sectionId, title, kind, max, weight, date, extra.instructions ?? null, !!extra.accepts, extra.dueAt ?? null, S.teacherUserId],
    );
    await event(tx, inst, S.teacherUserId, "gradebook.assessment_created", a.id, { sectionId: S.sectionId, kind });
    return a.id;
  };
  const enter = async (assessmentId: string, rows: { personId: string; score: number | null; mark?: string; comment?: string }[]) => {
    for (const r of rows)
      await q(tx, "insert into assessment_results (institution_id, assessment_id, person_id, score, mark, comment, entered_by) values ($1,$2,$3,$4,$5,$6,$7)", [
        inst,
        assessmentId,
        r.personId,
        r.mark && r.mark !== "graded" ? null : r.score,
        r.mark ?? "graded",
        r.comment ?? null,
        S.teacherUserId,
      ]);
  };
  // Deterministic synthetic scores.
  const score = (i: number, max: number, spread: number, base: number) => Math.min(max, base + ((i * 7) % spread));

  // 2. Published: Unit 1 test (out of 50).
  const unit1 = await create("Unit 1 test", "test", 50, 1, addDays(ids.today, -14));
  await enter(
    unit1,
    learners.map((p, i) => (i === 4 ? { personId: p, score: null, mark: "absent" } : { personId: p, score: score(i, 50, 22, 28), comment: i === 0 ? "Clear working. Well done." : undefined })),
  );
  await q(
    tx,
    `update assessments set results_status='published', submitted_by=$2, submitted_at=now() - interval '12 days', reviewed_by=$3, reviewed_at=now() - interval '11 days',
            published_by=$3, published_at=now() - interval '11 days', version=4 where id=$1`,
    [unit1, S.teacherUserId, S.reviewerUserId],
  );
  await event(tx, inst, S.teacherUserId, "gradebook.submitted", unit1, { results: learners.length, resubmission: false });
  await event(tx, inst, S.reviewerUserId, "gradebook.approved", unit1);
  await event(tx, inst, S.reviewerUserId, "gradebook.published", unit1, { recipients: 2 });
  // Results notice in the learner's and guardian's inboxes.
  const [ann] = await q<{ id: string }>(
    tx,
    `insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key, kind)
     values ($1,$2,$3,$4,2,$5, now() - interval '11 days', $6, 'notice') returning id`,
    [
      inst,
      "Results published: Unit 1 test",
      "Results for Unit 1 test (Grade 7A) are now available. Open My results, or My learners, to see them.",
      JSON.stringify({ campusIds: [], sectionIds: [S.sectionId], roles: ["student", "guardian"] }),
      S.reviewerUserId,
      `results-published-${unit1}`,
    ],
  );
  await q(tx, "insert into inbox_items (institution_id, announcement_id, user_id) select $1, $2, unnest($3::uuid[]) on conflict do nothing", [inst, ann.id, [S.studentUserId, S.guardianUserId]]);

  // 3. In review: Midterm exam (out of 100, weight 2), submitted by Dara; the registrar can approve.
  const midterm = await create("Midterm exam", "exam", 100, 2, addDays(ids.today, -5));
  await enter(
    midterm,
    learners.map((p, i) => (i === 7 ? { personId: p, score: null, mark: "excused" } : { personId: p, score: score(i, 100, 41, 55) })),
  );
  await q(tx, "update assessments set results_status='in_review', submitted_by=$2, submitted_at=now() - interval '2 days', version=3 where id=$1", [midterm, S.teacherUserId]);
  await event(tx, inst, S.teacherUserId, "gradebook.submitted", midterm, { results: learners.length, resubmission: false });

  // 4. Draft: Reading quiz (out of 10, weight 0.5) with the first five scores entered.
  const quiz = await create("Reading quiz", "quiz", 10, 0.5, addDays(ids.today, -1));
  await enter(
    quiz,
    learners.slice(0, 5).map((p, i) => ({ personId: p, score: score(i, 10, 5, 6) })),
  );
  await q(tx, "update assessments set version=2 where id=$1", [quiz]);

  // 5. Assignment with one submission from Chanthy Demo (S-001).
  const essay = await create("Essay: My village", "assignment", 20, 1, addDays(ids.today, 7), {
    accepts: true,
    dueAt: `${addDays(ids.today, 7)}T17:00`,
    instructions: "Write 300 words about the place you live. You can type your essay or attach a file.",
  });
  const [sub] = await q<{ id: string }>(
    tx,
    `insert into submissions (institution_id, assessment_id, person_id, attempt, body, submitted_by, submitted_at, is_late, submit_key)
     values ($1,$2,$3,1,$4,$5, now() - interval '1 day', false, $6) returning id`,
    [inst, essay, learners[0], "My village is next to a river. (Synthetic demo submission.)", S.studentUserId, `demo-seed-${essay}`],
  );
  const file = new TextEncoder().encode("My village — draft notes.\nSynthetic demo file for TamDan.\n");
  await q(tx, "insert into submission_files (institution_id, submission_id, filename, content_type, size_bytes, data) values ($1,$2,$3,$4,$5,$6)", [
    inst,
    sub.id,
    "my-village-notes.txt",
    "text/plain; charset=utf-8",
    file.length,
    file,
  ]);
}
