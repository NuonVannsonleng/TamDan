// Gradebook: assessments, result entry, review and publishing (phase 2, spec section 8).
// Spec outcome: "A teacher enters results, a reviewer approves them and the learner sees only
// published results."
// - results_status: draft → in_review → (returned → in_review)* → approved → published.
// - Teachers enter results only for sections they teach (ctx.teachingSectionIds); staff with
//   academics.manage may too. Reviewers (grades.review) act within their campus scope and may not
//   approve results they submitted themselves (separation of duties).
// - Optimistic concurrency on assessments.version surfaces competing edits.
// - After publication, changes are amendments that keep the original values.
// - Learners and guardians only ever read published assessments: nothing about drafts, reviews or
//   approved-but-unpublished results (not even counts or averages) reaches them.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { bandFor, isPass, itemPercent, round2, weightedPercent, type ScoredItem } from "@/lib/grading";
import { isIsoDate } from "@/lib/dates";
import { createT, isLocale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import type { Permission } from "@/lib/permissions";
import { rosterOn } from "./students";
import { schemeForSection, schemesForSections, type Scheme } from "./grading";
import { audit } from "./audit";

export const ASSESSMENT_KINDS = ["exam", "test", "quiz", "assignment", "project", "practical", "other"] as const;
export type AssessmentKind = (typeof ASSESSMENT_KINDS)[number];
export const RESULT_MARKS = ["graded", "absent", "excused", "missing"] as const;
export type ResultMark = (typeof RESULT_MARKS)[number];
export const RESULTS_STATUSES = ["draft", "in_review", "returned", "approved", "published"] as const;
export type ResultsStatus = (typeof RESULTS_STATUSES)[number];

const EDITABLE: ResultsStatus[] = ["draft", "returned"];

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

const uuidOk = (s: unknown): s is string => z.string().uuid().safeParse(s).success;

/** A timestamp as a value for <input type="datetime-local"> in the institution's time zone. */
export function localDateTimeInput(d: Date | string | null, timeZone: string): string {
  if (!d) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(d))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// ───────────── Sections and access ─────────────

export interface GbSection {
  id: string;
  name: string;
  kind: string;
  campus_id: string;
  campus_name: string;
  course_name: string | null;
  archived_at: Date | null;
  /** The section's own scheme (null = institution default). */
  grading_scheme_id: string | null;
}

async function loadSection(tx: Queryable, sectionId: string): Promise<GbSection | null> {
  if (!uuidOk(sectionId)) return null;
  return one<GbSection>(
    tx,
    `select s.id, s.name, s.kind, s.campus_id, c.name as campus_name, co.name as course_name, s.archived_at, s.grading_scheme_id
       from sections s join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id where s.id=$1`,
    [sectionId],
  );
}

export interface SectionAccess {
  enter: boolean;
  review: boolean;
  view: boolean;
}

function scoped(ctx: WorkspaceCtx, p: Permission, campusId: string) {
  return can(ctx, p) && inCampusScope(ctx, p, campusId);
}

export function sectionAccess(ctx: WorkspaceCtx, s: { id: string; campus_id: string }): SectionAccess {
  const enter = (can(ctx, "grades.enter") && ctx.teachingSectionIds.includes(s.id)) || scoped(ctx, "academics.manage", s.campus_id);
  const review = scoped(ctx, "grades.review", s.campus_id);
  const view = enter || review || scoped(ctx, "grades.view", s.campus_id);
  return { enter, review, view };
}

/** Campus filter covering every staff permission that grants gradebook visibility (null = all). */
function staffCampuses(ctx: WorkspaceCtx): { any: boolean; campuses: string[] | null } {
  const perms: Permission[] = ["grades.view", "grades.review", "academics.manage"];
  let any = false;
  const ids = new Set<string>();
  for (const p of perms) {
    if (!can(ctx, p)) continue;
    any = true;
    const s = campusScope(ctx, p);
    if (s === null) return { any: true, campuses: null };
    for (const c of s) ids.add(c);
  }
  return { any, campuses: any ? [...ids] : [] };
}

// ───────────── Assessments ─────────────

export interface AssessmentRow {
  id: string;
  section_id: string;
  period_id: string | null;
  period_name: string | null;
  title: string;
  kind: AssessmentKind;
  max_score: number;
  weight: number;
  assessment_date: string | null;
  due_at: Date | null;
  instructions: string | null;
  accepts_submissions: boolean;
  allow_late: boolean;
  results_status: ResultsStatus;
  submitted_by: string | null;
  submitted_by_name: string | null;
  submitted_at: Date | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | null;
  review_comment: string | null;
  published_by_name: string | null;
  published_at: Date | null;
  version: number;
  archived_at: Date | null;
  created_at: Date;
}

const ASSESSMENT_SELECT = `
  select a.id, a.section_id, a.period_id, ap.name as period_name, a.title, a.kind, a.max_score, a.weight, a.assessment_date, a.due_at,
         a.instructions, a.accepts_submissions, a.allow_late, a.results_status, a.submitted_by, su.display_name as submitted_by_name, a.submitted_at,
         ru.display_name as reviewed_by_name, a.reviewed_at, a.review_comment, pu.display_name as published_by_name, a.published_at,
         a.version, a.archived_at, a.created_at
    from assessments a
    left join academic_periods ap on ap.id=a.period_id
    left join users su on su.id=a.submitted_by
    left join users ru on ru.id=a.reviewed_by
    left join users pu on pu.id=a.published_by`;

function normAssessment(r: AssessmentRow): AssessmentRow {
  return { ...r, max_score: Number(r.max_score), weight: Number(r.weight) };
}

async function loadAssessment(tx: Queryable, id: string, lock = false): Promise<AssessmentRow | null> {
  if (!uuidOk(id)) return null;
  if (lock) await tx.query("select id from assessments where id=$1 for update", [id]);
  const r = await one<AssessmentRow>(tx, `${ASSESSMENT_SELECT} where a.id=$1`, [id]);
  return r ? normAssessment(r) : null;
}

const optUuid = z
  .union([z.string().uuid(), z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);
const optDate = z
  .union([z.literal(""), z.null(), z.string().refine(isIsoDate, "v.date")])
  .optional()
  .transform((v) => v || null);
const optDateTime = z
  .union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "v.invalid")])
  .optional()
  .transform((v) => v || null);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
const boolish = (dflt: boolean) =>
  z
    .union([z.boolean(), z.literal("on"), z.literal("true"), z.literal("false"), z.literal("")])
    .optional()
    .transform((v) => (v === undefined ? dflt : v === true || v === "on" || v === "true"));

const assessmentFields = {
  title: z.string().trim().min(1, "v.required").max(160),
  kind: z.enum(ASSESSMENT_KINDS).default("test"),
  maxScore: z.coerce.number().refine((n) => Number.isFinite(n) && n > 0 && n <= 99999, "gradebook.error.maxScore"),
  weight: z.coerce.number().refine((n) => Number.isFinite(n) && n >= 0 && n <= 1000, "gradebook.error.weight"),
  assessmentDate: optDate,
  periodId: optUuid,
  instructions: optText(5000),
  acceptsSubmissions: boolish(false),
  dueAt: optDateTime,
  allowLate: boolish(true),
};
const createSchema = z.object({ sectionId: z.string().uuid(), ...assessmentFields });
const updateSchema = z.object(assessmentFields);
export type AssessmentInput = z.input<typeof createSchema>;

async function checkPeriod(tx: Queryable, periodId: string | null) {
  if (periodId && !(await one(tx, "select 1 from academic_periods where id=$1", [periodId]))) throw invalid({ periodId: "v.invalid" });
}

function checkSubmissionsModule(ctx: WorkspaceCtx, accepts: boolean) {
  if (accepts && !moduleEnabled(ctx, "assignments")) throw invalid({ acceptsSubmissions: "gradebook.error.assignmentsOff" });
}

export async function createAssessment(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertModule(ctx, "gradebook");
  const d = parse(createSchema, input);
  checkSubmissionsModule(ctx, d.acceptsSubmissions);
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, d.sectionId);
    if (!s) throw notFound();
    const acc = sectionAccess(ctx, s);
    if (!acc.view) throw notFound();
    if (!acc.enter) throw forbidden("gradebook.error.notYourSection");
    if (s.archived_at) throw conflict("gradebook.error.sectionArchived");
    await checkPeriod(tx, d.periodId);
    const r = (await one<{ id: string }>(
      tx,
      `insert into assessments (institution_id, section_id, period_id, title, kind, max_score, weight, assessment_date, instructions,
                                accepts_submissions, due_at, allow_late, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, case when $11::text is null then null else ($11::timestamp at time zone $14) end, $12, $13) returning id`,
      [
        ctx.institution.id,
        d.sectionId,
        d.periodId,
        d.title,
        d.kind,
        d.maxScore,
        d.weight,
        d.assessmentDate,
        d.instructions,
        d.acceptsSubmissions,
        d.acceptsSubmissions ? d.dueAt : null,
        d.allowLate,
        ctx.user.id,
        ctx.institution.timezone,
      ],
    ))!;
    await audit(tx, ctx.institution.id, "gradebook.assessment_created", "assessment", r.id, { sectionId: d.sectionId, kind: d.kind });
    return r;
  });
}

async function assessmentWithAccess(tx: Queryable, ctx: WorkspaceCtx, id: string, lock = false) {
  const a = await loadAssessment(tx, id, lock);
  if (!a) throw notFound();
  const s = (await loadSection(tx, a.section_id))!;
  const acc = sectionAccess(ctx, s);
  if (!acc.view) throw notFound();
  return { a, s, acc };
}

/** Edit an assessment. Max score and weight are fixed once results are in review or later. */
export async function updateAssessment(ctx: WorkspaceCtx, assessmentId: string, input: unknown) {
  assertModule(ctx, "gradebook");
  const d = parse(updateSchema, input);
  await ctxTx(ctx, async (tx) => {
    const { a, acc } = await assessmentWithAccess(tx, ctx, assessmentId, true);
    if (!a.accepts_submissions) checkSubmissionsModule(ctx, d.acceptsSubmissions);
    if (!acc.enter) throw forbidden("gradebook.error.notYourSection");
    if (a.archived_at) throw conflict("gradebook.error.archived");
    const scoringChanged = d.maxScore !== a.max_score || d.weight !== a.weight;
    if (scoringChanged && !EDITABLE.includes(a.results_status)) throw conflict("gradebook.error.scoringLocked");
    if (d.maxScore < a.max_score) {
      const over = await one(tx, "select 1 from assessment_results where assessment_id=$1 and score > $2", [a.id, d.maxScore]);
      if (over) throw invalid({ maxScore: "gradebook.error.maxBelowScores" });
    }
    await checkPeriod(tx, d.periodId);
    await tx.query(
      `update assessments set title=$2, kind=$3, max_score=$4, weight=$5, assessment_date=$6, period_id=$7, instructions=$8, accepts_submissions=$9,
              due_at = case when $10::text is null then null else ($10::timestamp at time zone $12) end, allow_late=$11, version=version+1
        where id=$1`,
      [a.id, d.title, d.kind, d.maxScore, d.weight, d.assessmentDate, d.periodId, d.instructions, d.acceptsSubmissions, d.acceptsSubmissions ? d.dueAt : null, d.allowLate, ctx.institution.timezone],
    );
    await audit(tx, ctx.institution.id, "gradebook.assessment_updated", "assessment", a.id, { scoringChanged });
  });
}

/** Archive an assessment that has not been approved or published. */
export async function archiveAssessment(ctx: WorkspaceCtx, assessmentId: string) {
  assertModule(ctx, "gradebook");
  await ctxTx(ctx, async (tx) => {
    const { a, acc } = await assessmentWithAccess(tx, ctx, assessmentId, true);
    if (!acc.enter) throw forbidden("gradebook.error.notYourSection");
    if (a.archived_at) return;
    if (a.results_status === "approved" || a.results_status === "published") throw conflict("gradebook.error.archiveLocked");
    await tx.query("update assessments set archived_at=now(), version=version+1 where id=$1", [a.id]);
    await audit(tx, ctx.institution.id, "gradebook.assessment_archived", "assessment", a.id, {});
  });
}

// ───────────── Results ─────────────

export interface ResultRow {
  person_id: string;
  display_name: string;
  local_name: string | null;
  student_number: string;
  result_id: string | null;
  score: number | null;
  mark: ResultMark | null;
  comment: string | null;
  percent: number | null;
  amended: boolean;
  /** Latest submission (assignments), for linking a submission to its result row. */
  submission: { id: string; attempt: number; is_late: boolean; submitted_at: Date } | null;
}

export interface AssessmentView {
  assessment: AssessmentRow;
  section: GbSection;
  scheme: Scheme | null;
  rosterDate: string;
  rows: ResultRow[];
  access: {
    enter: boolean;
    review: boolean;
    canEdit: boolean;
    canSubmit: boolean;
    canApprove: boolean;
    ownSubmission: boolean;
    canReturn: boolean;
    canPublish: boolean;
    canAmend: boolean;
  };
  amendments: { id: string; person_name: string; old_score: number | null; old_mark: ResultMark; new_score: number | null; new_mark: ResultMark; reason: string; editor: string; created_at: Date }[];
  history: { id: string; action: string; actor_name: string | null; created_at: Date }[];
  summary: { entered: number; total: number; average: number | null };
}

const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function buildAssessmentView(tx: Queryable, ctx: WorkspaceCtx, assessmentId: string): Promise<AssessmentView> {
  const { a, s, acc } = await assessmentWithAccess(tx, ctx, assessmentId);
  if (a.archived_at && !acc.enter && !acc.review) throw notFound();
  const rosterDate = a.assessment_date ?? ctx.today;
  const results = await many<{ id: string; person_id: string; score: string | null; mark: ResultMark; comment: string | null; amended: boolean }>(
    tx,
    `select r.id, r.person_id, r.score, r.mark, r.comment, exists (select 1 from result_amendments m where m.result_id=r.id) as amended
       from assessment_results r where r.assessment_id=$1`,
    [a.id],
  );
  const byPerson = new Map(results.map((r) => [r.person_id, r]));
  let people: { person_id: string; display_name: string; local_name: string | null; student_number: string }[];
  if (EDITABLE.includes(a.results_status)) {
    people = await rosterOn(tx, a.section_id, rosterDate);
  } else {
    // In review or later: the snapshot of results submitted.
    people = await many(
      tx,
      `select r.person_id, p.display_name, p.local_name, sp.student_number from assessment_results r
         join people p on p.id=r.person_id join student_profiles sp on sp.person_id=r.person_id
        where r.assessment_id=$1 order by p.display_name`,
      [a.id],
    );
  }
  const subs = a.accepts_submissions
    ? await many<{ id: string; person_id: string; attempt: number; is_late: boolean; submitted_at: Date }>(
        tx,
        `select distinct on (person_id) id, person_id, attempt, is_late, submitted_at from submissions where assessment_id=$1 order by person_id, attempt desc`,
        [a.id],
      )
    : [];
  const subBy = new Map(subs.map((x) => [x.person_id, x]));
  const rows: ResultRow[] = people.map((p) => {
    const r = byPerson.get(p.person_id);
    const score = numOrNull(r?.score);
    const mark = r?.mark ?? null;
    const sub = subBy.get(p.person_id);
    return {
      ...p,
      result_id: r?.id ?? null,
      score,
      mark,
      comment: r?.comment ?? null,
      percent: mark ? itemPercent({ score, maxScore: a.max_score, weight: a.weight, mark }) : null,
      amended: r?.amended ?? false,
      submission: sub ? { id: sub.id, attempt: sub.attempt, is_late: sub.is_late, submitted_at: sub.submitted_at } : null,
    };
  });
  const scheme = await schemeForSection(tx, a.section_id);
  const amendments = (
    await many<AssessmentView["amendments"][number] & { old_score: string | null; new_score: string | null }>(
      tx,
      `select m.id, p.display_name as person_name, m.old_score, m.old_mark, m.new_score, m.new_mark, m.reason, u.display_name as editor, m.created_at
         from result_amendments m join assessment_results r on r.id=m.result_id join people p on p.id=r.person_id join users u on u.id=m.amended_by
        where r.assessment_id=$1 order by m.created_at`,
      [a.id],
    )
  ).map((m) => ({ ...m, old_score: numOrNull(m.old_score), new_score: numOrNull(m.new_score) }));
  const history = await many<AssessmentView["history"][number]>(
    tx,
    `select e.id, e.action, u.display_name as actor_name, e.created_at from audit_events e left join users u on u.id=e.actor_user_id
      where e.target_type='assessment' and e.target_id=$1 order by e.created_at, e.id`,
    [a.id],
  );
  const counted = rows.filter((r) => r.percent !== null);
  const ownSubmission = a.submitted_by === ctx.user.id;
  const live = !a.archived_at;
  return {
    assessment: a,
    section: s,
    scheme,
    rosterDate,
    rows,
    access: {
      enter: acc.enter,
      review: acc.review,
      canEdit: live && acc.enter && EDITABLE.includes(a.results_status),
      canSubmit: live && acc.enter && EDITABLE.includes(a.results_status),
      canApprove: live && acc.review && a.results_status === "in_review" && !ownSubmission,
      ownSubmission,
      canReturn: live && acc.review && a.results_status === "in_review",
      canPublish: live && acc.review && a.results_status === "approved",
      canAmend: live && acc.review && a.results_status === "published",
    },
    amendments,
    history,
    summary: {
      entered: rows.filter((r) => r.mark !== null).length,
      total: rows.length,
      average: counted.length ? round2(counted.reduce((x, r) => x + (r.percent as number), 0) / counted.length) : null,
    },
  };
}

/** Staff view of one assessment: roster with results, workflow state, amendments and history. */
export async function getAssessment(ctx: WorkspaceCtx, assessmentId: string): Promise<AssessmentView> {
  assertModule(ctx, "gradebook");
  return ctxTx(ctx, (tx) => buildAssessmentView(tx, ctx, assessmentId));
}

const scoreValue = z
  .union([z.null(), z.undefined(), z.literal(""), z.number(), z.string().trim()])
  .transform((v, c) => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v.replace(",", "."));
    if (!Number.isFinite(n)) {
      c.addIssue({ code: "custom", message: "gradebook.error.scoreNumber" });
      return z.NEVER;
    }
    return n;
  });
const resultSchema = z.object({
  personId: z.string().uuid(),
  score: scoreValue,
  mark: z.enum(RESULT_MARKS).default("graded"),
  comment: optText(500),
});
const saveSchema = z.object({
  assessmentId: z.string().uuid(),
  baseVersion: z.number().int().min(1),
  results: z.array(resultSchema).max(2000),
});
const submitSchema = z.object({
  assessmentId: z.string().uuid(),
  baseVersion: z.number().int().min(1),
  results: z.array(resultSchema).max(2000).optional(),
});
export type ResultInput = z.input<typeof resultSchema>;

function conflictWith(view: AssessmentView, key: string) {
  return new AppError("conflict", key, undefined, {
    server: {
      version: view.assessment.version,
      status: view.assessment.results_status,
      results: view.rows.map((r) => ({ personId: r.person_id, score: r.score, mark: r.mark, comment: r.comment })),
    },
  });
}

async function writeResults(tx: Queryable, ctx: WorkspaceCtx, a: AssessmentRow, eligible: Set<string>, results: z.output<typeof resultSchema>[]) {
  const fields: Record<string, string> = {};
  for (const r of results) {
    if (!eligible.has(r.personId)) throw invalid({ results: "gradebook.error.notOnRoster" }, "gradebook.error.notOnRoster");
    if (r.mark === "graded" && r.score !== null && (r.score < 0 || r.score > a.max_score)) fields[`score.${r.personId}`] = "gradebook.error.scoreRange";
  }
  if (Object.keys(fields).length) throw new AppError("validation", "gradebook.error.scoreRange", fields, { max: a.max_score });
  for (const r of results) {
    const score = r.mark === "graded" ? r.score : null;
    if (r.mark === "graded" && score === null && !r.comment) {
      // Nothing entered for this learner.
      await tx.query("delete from assessment_results where assessment_id=$1 and person_id=$2", [a.id, r.personId]);
      continue;
    }
    await tx.query(
      `insert into assessment_results (institution_id, assessment_id, person_id, score, mark, comment, entered_by) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (institution_id, assessment_id, person_id) do update
         set score=excluded.score, mark=excluded.mark, comment=excluded.comment, entered_by=excluded.entered_by, entered_at=now(),
             version=assessment_results.version+1
       where assessment_results.score is distinct from excluded.score or assessment_results.mark is distinct from excluded.mark
          or assessment_results.comment is distinct from excluded.comment`,
      [ctx.institution.id, a.id, r.personId, score, r.mark, r.comment, ctx.user.id],
    );
  }
}

async function lockForEntry(tx: Queryable, ctx: WorkspaceCtx, assessmentId: string, baseVersion: number) {
  const { a, acc } = await assessmentWithAccess(tx, ctx, assessmentId, true);
  if (!acc.enter) throw forbidden("gradebook.error.notYourSection");
  if (a.archived_at) throw conflict("gradebook.error.archived");
  if (!EDITABLE.includes(a.results_status)) throw conflictWith(await buildAssessmentView(tx, ctx, a.id), "gradebook.error.notEditable");
  if (a.version !== baseVersion) throw conflictWith(await buildAssessmentView(tx, ctx, a.id), "gradebook.error.concurrentEdit");
  return a;
}

/** Save scores and marks (draft or returned results only). Stale versions get a conflict. */
export async function saveResults(ctx: WorkspaceCtx, input: unknown): Promise<{ version: number }> {
  assertModule(ctx, "gradebook");
  const d = parse(saveSchema, input);
  return ctxTx(ctx, async (tx) => {
    const a = await lockForEntry(tx, ctx, d.assessmentId, d.baseVersion);
    const roster = await rosterOn(tx, a.section_id, a.assessment_date ?? ctx.today);
    await writeResults(tx, ctx, a, new Set(roster.map((r) => r.person_id)), d.results);
    const r = await one<{ version: number }>(tx, "update assessments set version=version+1 where id=$1 returning version", [a.id]);
    return { version: r!.version };
  });
}

/**
 * Submit results for review (optionally saving the given results first). Every learner on the
 * roster needs a score or a non-graded mark (absent, excused, missing).
 */
export async function submitForReview(ctx: WorkspaceCtx, input: unknown): Promise<{ version: number }> {
  assertModule(ctx, "gradebook");
  const d = parse(submitSchema, input);
  return ctxTx(ctx, async (tx) => {
    const a = await lockForEntry(tx, ctx, d.assessmentId, d.baseVersion);
    const roster = await rosterOn(tx, a.section_id, a.assessment_date ?? ctx.today);
    const eligible = new Set(roster.map((r) => r.person_id));
    if (d.results) await writeResults(tx, ctx, a, eligible, d.results);
    const have = await many<{ person_id: string; score: string | null; mark: ResultMark }>(tx, "select person_id, score, mark from assessment_results where assessment_id=$1", [a.id]);
    const done = new Set(have.filter((h) => h.mark !== "graded" || h.score !== null).map((h) => h.person_id));
    const missing = roster.filter((r) => !done.has(r.person_id)).map((r) => r.person_id);
    if (!roster.length) throw new AppError("validation", "gradebook.error.emptyRoster", { results: "gradebook.error.emptyRoster" });
    if (missing.length) throw new AppError("validation", "gradebook.error.incomplete", { results: "gradebook.error.incomplete" }, { missing });
    // Results of learners no longer on the roster (enrollment ended) are not part of the submission.
    await tx.query("delete from assessment_results where assessment_id=$1 and not (person_id = any($2::uuid[]))", [a.id, [...eligible]]);
    const r = await one<{ version: number }>(
      tx,
      "update assessments set results_status='in_review', submitted_by=$2, submitted_at=now(), version=version+1 where id=$1 returning version",
      [a.id, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "gradebook.submitted", "assessment", a.id, { results: roster.length, resubmission: a.results_status === "returned" });
    return { version: r!.version };
  });
}

const reviewSchema = z.object({ assessmentId: z.string().uuid(), comment: optText(1000) });
const returnSchema = z.object({
  assessmentId: z.string().uuid(),
  comment: z.string().trim().min(3, "gradebook.error.commentRequired").max(1000),
});

async function lockForReview(tx: Queryable, ctx: WorkspaceCtx, assessmentId: string, status: ResultsStatus) {
  const { a, acc } = await assessmentWithAccess(tx, ctx, assessmentId, true);
  if (!acc.review) throw forbidden();
  if (a.archived_at) throw conflict("gradebook.error.archived");
  if (a.results_status !== status) throw conflict("gradebook.error.wrongStatus", { status: a.results_status });
  return a;
}

/** Approve results in review. Reviewers cannot approve results they submitted themselves. */
export async function approveResults(ctx: WorkspaceCtx, input: unknown) {
  assertModule(ctx, "gradebook");
  const d = parse(reviewSchema, input);
  await ctxTx(ctx, async (tx) => {
    const a = await lockForReview(tx, ctx, d.assessmentId, "in_review");
    if (a.submitted_by === ctx.user.id) throw forbidden("gradebook.error.ownSubmission");
    await tx.query("update assessments set results_status='approved', reviewed_by=$2, reviewed_at=now(), review_comment=$3, version=version+1 where id=$1", [
      a.id,
      ctx.user.id,
      d.comment,
    ]);
    await audit(tx, ctx.institution.id, "gradebook.approved", "assessment", a.id, {});
  });
}

/** Return results to the teacher with a required comment. */
export async function returnResults(ctx: WorkspaceCtx, input: unknown) {
  assertModule(ctx, "gradebook");
  const d = parse(returnSchema, input);
  await ctxTx(ctx, async (tx) => {
    const a = await lockForReview(tx, ctx, d.assessmentId, "in_review");
    await tx.query("update assessments set results_status='returned', reviewed_by=$2, reviewed_at=now(), review_comment=$3, version=version+1 where id=$1", [
      a.id,
      ctx.user.id,
      d.comment,
    ]);
    // The comment stays on the assessment (it may name learners); the audit keeps the event only.
    await audit(tx, ctx.institution.id, "gradebook.returned", "assessment", a.id, {});
  });
}

/** Publish approved results and notify learners and guardians allowed to see results. */
export async function publishResults(ctx: WorkspaceCtx, input: unknown): Promise<{ recipients: number }> {
  assertModule(ctx, "gradebook");
  const d = parse(z.object({ assessmentId: z.string().uuid() }), input);
  return ctxTx(ctx, async (tx) => {
    const a = await lockForReview(tx, ctx, d.assessmentId, "approved");
    const s = (await loadSection(tx, a.section_id))!;
    await tx.query("update assessments set results_status='published', published_by=$2, published_at=now(), version=version+1 where id=$1", [a.id, ctx.user.id]);
    const recipients = await notifyPublished(tx, ctx, a, s);
    await audit(tx, ctx.institution.id, "gradebook.published", "assessment", a.id, { recipients });
    return { recipients };
  });
}

/**
 * Inbox notice for each learner with an account and each guardian whose link allows results
 * (verified, not revoked or expired, adult learners' consent). Delivered as an in-app
 * announcement written in the institution's language; it names the assessment only.
 */
async function notifyPublished(tx: Queryable, ctx: WorkspaceCtx, a: AssessmentRow, s: GbSection): Promise<number> {
  const users = (
    await many<{ user_id: string }>(
      tx,
      `with learners as (select person_id from assessment_results where assessment_id=$1),
            usable as (
              select gl.guardian_person_id from guardian_links gl join people p on p.id=gl.student_person_id
               where gl.student_person_id in (select person_id from learners)
                 and gl.revoked_at is null and gl.verified_at is not null and gl.can_view_results
                 and (gl.expires_at is null or gl.expires_at > now())
                 and (p.birth_date is null or p.birth_date > ($2::date - interval '18 years') or gl.student_authorized_at is not null))
       select distinct m.user_id from memberships m join role_grants g on g.membership_id=m.id and g.revoked_at is null
        where m.status='active' and (
          (g.role='student' and m.person_id in (select person_id from learners))
          or (g.role='guardian' and m.person_id in (select guardian_person_id from usable)))`,
      [a.id, ctx.today],
    )
  ).map((r) => r.user_id);
  if (!users.length) return 0;
  const lang = isLocale(ctx.institution.language) ? ctx.institution.language : "en";
  const t = createT(messagesFor(lang));
  const section = s.course_name && s.course_name !== s.name ? `${s.course_name} · ${s.name}` : s.name;
  const ann = await one<{ id: string }>(
    tx,
    `insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key, kind)
     values ($1,$2,$3,$4,$5,$6,now(),$7,'notice') on conflict (institution_id, publish_key) do nothing returning id`,
    [
      ctx.institution.id,
      t("gradebook.notify.title", { title: a.title }),
      t("gradebook.notify.body", { title: a.title, section }),
      JSON.stringify({ campusIds: [], sectionIds: [a.section_id], roles: ["student", "guardian"] }),
      users.length,
      ctx.user.id,
      `results-published-${a.id}`,
    ],
  );
  if (!ann) return 0;
  await tx.query("insert into inbox_items (institution_id, announcement_id, user_id) select $1, $2, unnest($3::uuid[]) on conflict do nothing", [ctx.institution.id, ann.id, users]);
  return users.length;
}

const amendSchema = z.object({
  resultId: z.string().uuid(),
  score: scoreValue,
  mark: z.enum(RESULT_MARKS),
  reason: z.string().trim().min(3, "gradebook.error.reasonRequired").max(500),
});

/** Change a published result. The original values stay in result_amendments. */
export async function amendResult(ctx: WorkspaceCtx, input: unknown) {
  assertModule(ctx, "gradebook");
  const d = parse(amendSchema, input);
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ id: string; assessment_id: string; score: string | null; mark: ResultMark }>(
      tx,
      "select id, assessment_id, score, mark from assessment_results where id=$1 for update",
      [d.resultId],
    );
    if (!r) throw notFound();
    const { a, acc } = await assessmentWithAccess(tx, ctx, r.assessment_id, true);
    if (!acc.review) throw forbidden();
    if (a.results_status !== "published") throw conflict("gradebook.error.notPublished");
    const score = d.mark === "graded" ? d.score : null;
    if (d.mark === "graded" && score === null) throw invalid({ score: "gradebook.error.scoreRequired" });
    if (score !== null && (score < 0 || score > a.max_score)) throw invalid({ score: "gradebook.error.scoreRange" });
    const oldScore = numOrNull(r.score);
    if (oldScore === score && r.mark === d.mark) return;
    await tx.query(
      "insert into result_amendments (institution_id, result_id, old_score, old_mark, new_score, new_mark, reason, amended_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [ctx.institution.id, r.id, oldScore, r.mark, score, d.mark, d.reason, ctx.user.id],
    );
    await tx.query("update assessment_results set score=$2, mark=$3, entered_by=$4, entered_at=now(), version=version+1 where id=$1", [r.id, score, d.mark, ctx.user.id]);
    await tx.query("update assessments set version=version+1 where id=$1", [a.id]);
    // Scores and the reason stay in the restricted amendment record, not in the audit details.
    await audit(tx, ctx.institution.id, "gradebook.result_amended", "assessment", a.id, { resultId: r.id });
  });
}

// ───────────── Staff views ─────────────

export interface GradebookSectionRow {
  id: string;
  name: string;
  kind: string;
  campus_name: string;
  course_name: string | null;
  enrolled: number;
  assessments: number;
  in_review: number;
  open: number;
  mine: boolean;
}

/** Sections in the caller's gradebook: their own classes plus, for staff, sections in scope. */
export async function gradebookSections(ctx: WorkspaceCtx): Promise<GradebookSectionRow[]> {
  assertModule(ctx, "gradebook");
  const staff = staffCampuses(ctx);
  const teaches = can(ctx, "grades.enter");
  if (!staff.any && !teaches) throw forbidden();
  const own = teaches ? ctx.teachingSectionIds : [];
  return ctxTx(ctx, async (tx) => {
    const rows = await many<Omit<GradebookSectionRow, "mine">>(
      tx,
      `select s.id, s.name, s.kind, c.name as campus_name, co.name as course_name,
              (select count(*)::int from enrollments e where e.section_id=s.id and e.start_date <= $4 and (e.end_date is null or e.end_date >= $4)) as enrolled,
              (select count(*)::int from assessments a where a.section_id=s.id and a.archived_at is null) as assessments,
              (select count(*)::int from assessments a where a.section_id=s.id and a.archived_at is null and a.results_status='in_review') as in_review,
              (select count(*)::int from assessments a where a.section_id=s.id and a.archived_at is null and a.results_status in ('draft','returned')) as open
         from sections s join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id
        where s.archived_at is null
          and (s.id = any($1::uuid[]) or ($2 and ($3::uuid[] is null or s.campus_id = any($3))))
        order by c.name, co.code nulls first, s.name`,
      [own, staff.any, staff.campuses, ctx.today],
    );
    return rows.map((r) => ({ ...r, mine: own.includes(r.id) }));
  });
}

export interface GridCell {
  score: number | null;
  mark: ResultMark;
  percent: number | null;
}
export interface SectionGradebook {
  section: GbSection;
  scheme: Scheme | null;
  access: SectionAccess;
  assessments: AssessmentRow[];
  learners: {
    person_id: string;
    display_name: string;
    local_name: string | null;
    student_number: string;
    onRoster: boolean;
    cells: Record<string, GridCell>;
    percent: number | null;
    band: string | null;
    passed: boolean | null;
  }[];
}

/**
 * Assessments × learners grid with a running weighted percentage over every entered result
 * (staff view; includes unpublished results and is never shown to learners or guardians).
 */
export async function getSectionGradebook(ctx: WorkspaceCtx, sectionId: string): Promise<SectionGradebook> {
  assertModule(ctx, "gradebook");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, sectionId);
    if (!s) throw notFound();
    const access = sectionAccess(ctx, s);
    if (!access.view) throw notFound();
    const assessments = (await many<AssessmentRow>(tx, `${ASSESSMENT_SELECT} where a.section_id=$1 and a.archived_at is null order by a.assessment_date nulls last, a.created_at`, [s.id])).map(
      normAssessment,
    );
    const roster = await rosterOn(tx, s.id, ctx.today);
    const results = await many<{ assessment_id: string; person_id: string; score: string | null; mark: ResultMark; display_name: string; local_name: string | null; student_number: string }>(
      tx,
      `select r.assessment_id, r.person_id, r.score, r.mark, p.display_name, p.local_name, sp.student_number
         from assessment_results r join assessments a on a.id=r.assessment_id and a.archived_at is null
         join people p on p.id=r.person_id join student_profiles sp on sp.person_id=r.person_id
        where a.section_id=$1`,
      [s.id],
    );
    const people = new Map<string, { person_id: string; display_name: string; local_name: string | null; student_number: string; onRoster: boolean }>();
    for (const r of roster) people.set(r.person_id, { ...r, onRoster: true });
    for (const r of results)
      if (!people.has(r.person_id)) people.set(r.person_id, { person_id: r.person_id, display_name: r.display_name, local_name: r.local_name, student_number: r.student_number, onRoster: false });
    const scheme = await schemeForSection(tx, s.id);
    const byA = new Map(assessments.map((a) => [a.id, a]));
    const learners = [...people.values()]
      .sort((x, y) => Number(y.onRoster) - Number(x.onRoster) || x.display_name.localeCompare(y.display_name))
      .map((p) => {
        const cells: Record<string, GridCell> = {};
        const items: ScoredItem[] = [];
        for (const r of results.filter((x) => x.person_id === p.person_id)) {
          const a = byA.get(r.assessment_id)!;
          const item: ScoredItem = { score: numOrNull(r.score), maxScore: a.max_score, weight: a.weight, mark: r.mark };
          cells[r.assessment_id] = { score: item.score, mark: r.mark, percent: itemPercent(item) };
          items.push(item);
        }
        const percent = weightedPercent(items);
        return {
          ...p,
          cells,
          percent,
          band: scheme ? (bandFor(percent, scheme.bands)?.label ?? null) : null,
          passed: scheme ? isPass(percent, scheme.passPercent, scheme.bands) : null,
        };
      });
    return { section: s, scheme, access, assessments, learners };
  });
}

export interface ReviewItem {
  id: string;
  title: string;
  kind: AssessmentKind;
  results_status: ResultsStatus;
  section_id: string;
  section_name: string;
  course_name: string | null;
  campus_name: string;
  submitted_by_name: string | null;
  submitted_at: Date | null;
  reviewed_by_name: string | null;
  results: number;
  own: boolean;
}

/** Results waiting for a decision (in review) or for publication (approved), within scope. */
export async function reviewQueue(ctx: WorkspaceCtx): Promise<{ inReview: ReviewItem[]; approved: ReviewItem[] }> {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grades.review");
  const scope = campusScope(ctx, "grades.review");
  return ctxTx(ctx, async (tx) => {
    const rows = await many<ReviewItem & { submitted_by: string | null }>(
      tx,
      `select a.id, a.title, a.kind, a.results_status, a.section_id, s.name as section_name, co.name as course_name, c.name as campus_name,
              su.display_name as submitted_by_name, a.submitted_at, ru.display_name as reviewed_by_name, a.submitted_by,
              (select count(*)::int from assessment_results r where r.assessment_id=a.id) as results
         from assessments a join sections s on s.id=a.section_id join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id
         left join users su on su.id=a.submitted_by left join users ru on ru.id=a.reviewed_by
        where a.archived_at is null and a.results_status in ('in_review','approved') and ($1::uuid[] is null or s.campus_id = any($1))
        order by a.submitted_at nulls last, a.created_at`,
      [scope],
    );
    const items = rows.map(({ submitted_by, ...r }) => ({ ...r, own: submitted_by === ctx.user.id }));
    return { inReview: items.filter((i) => i.results_status === "in_review"), approved: items.filter((i) => i.results_status === "approved") };
  });
}

// ───────────── Learner and guardian views (published only) ─────────────

export interface PublishedAssessmentResult {
  id: string;
  title: string;
  kind: AssessmentKind;
  assessment_date: string | null;
  max_score: number;
  weight: number;
  published_at: Date;
  score: number | null;
  mark: ResultMark;
  comment: string | null;
  percent: number | null;
  amended: boolean;
}
export interface PublishedSectionResults {
  section_id: string;
  section_name: string;
  course_name: string | null;
  scheme: { name: string; passPercent: number; bands: Scheme["bands"] } | null;
  assessments: PublishedAssessmentResult[];
  percent: number | null;
  band: string | null;
  passed: boolean | null;
}

/** Published results of one learner, grouped by section. Reads nothing else. */
async function publishedResultsFor(tx: Queryable, personId: string): Promise<PublishedSectionResults[]> {
  const rows = await many<{
    id: string;
    section_id: string;
    section_name: string;
    course_name: string | null;
    title: string;
    kind: AssessmentKind;
    assessment_date: string | null;
    max_score: string;
    weight: string;
    published_at: Date;
    score: string | null;
    mark: ResultMark;
    comment: string | null;
    amended: boolean;
  }>(
    tx,
    `select a.id, a.section_id, s.name as section_name, co.name as course_name, a.title, a.kind, a.assessment_date, a.max_score, a.weight, a.published_at,
            r.score, r.mark, r.comment, exists (select 1 from result_amendments m where m.result_id=r.id) as amended
       from assessment_results r
       join assessments a on a.id=r.assessment_id and a.results_status='published' and a.archived_at is null
       join sections s on s.id=a.section_id left join courses co on co.id=s.course_id
      where r.person_id=$1
      order by s.name, a.assessment_date nulls last, a.published_at`,
    [personId],
  );
  const sectionIds = [...new Set(rows.map((r) => r.section_id))];
  const schemes = await schemesForSections(tx, sectionIds);
  return sectionIds.map((sid) => {
    const mine = rows.filter((r) => r.section_id === sid);
    const scheme = schemes.get(sid) ?? null;
    const assessments: PublishedAssessmentResult[] = mine.map((r) => {
      const item: ScoredItem = { score: numOrNull(r.score), maxScore: Number(r.max_score), weight: Number(r.weight), mark: r.mark };
      return {
        id: r.id,
        title: r.title,
        kind: r.kind,
        assessment_date: r.assessment_date,
        max_score: item.maxScore,
        weight: item.weight,
        published_at: r.published_at,
        score: item.score,
        mark: r.mark,
        comment: r.comment,
        percent: itemPercent(item),
        amended: r.amended,
      };
    });
    const percent = weightedPercent(assessments.map((x) => ({ score: x.score, maxScore: x.max_score, weight: x.weight, mark: x.mark })));
    return {
      section_id: sid,
      section_name: mine[0].section_name,
      course_name: mine[0].course_name,
      scheme: scheme ? { name: scheme.name, passPercent: scheme.passPercent, bands: scheme.bands } : null,
      assessments,
      percent,
      band: scheme ? (bandFor(percent, scheme.bands)?.label ?? null) : null,
      passed: scheme ? isPass(percent, scheme.passPercent, scheme.bands) : null,
    };
  });
}

/** The signed-in learner's published results. */
export async function myResults(ctx: WorkspaceCtx): Promise<PublishedSectionResults[]> {
  assertModule(ctx, "gradebook");
  if (!ctx.isStudent) throw forbidden();
  return ctxTx(ctx, (tx) => publishedResultsFor(tx, ctx.personId));
}

/**
 * Published results of a learner for the learner themself or a guardian whose verified link
 * allows results (adult-learner consent is already applied in the context). Anyone else: 404.
 */
export async function learnerResults(
  ctx: WorkspaceCtx,
  personId: string,
): Promise<{ learner: { person_id: string; display_name: string; student_number: string }; sections: PublishedSectionResults[] }> {
  assertModule(ctx, "gradebook");
  if (!uuidOk(personId)) throw notFound();
  const self = ctx.isStudent && ctx.personId === personId;
  const guardian = ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewResults);
  if (!self && !guardian) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const learner = await one<{ person_id: string; display_name: string; student_number: string }>(
      tx,
      "select p.id as person_id, p.display_name, sp.student_number from people p join student_profiles sp on sp.person_id=p.id where p.id=$1",
      [personId],
    );
    if (!learner) throw notFound();
    return { learner, sections: await publishedResultsFor(tx, personId) };
  });
}
