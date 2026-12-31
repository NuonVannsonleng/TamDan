// Phase 2 progression: final course results, report cards, transcripts and cohort promotion.
// - Final results are computed only from published assessments, with the section's grading scheme
//   (or the institution default). Issued rows are never edited or deleted: re-finalizing writes a
//   new row and marks the old one superseded; withdrawals keep the row with status 'withdrawn'.
// - A report card is a snapshot. Once published it never changes, even if results change later.
// - Promotion closes old enrollments (never deletes them) and opens new ones in one transaction.
// Grade arithmetic comes from src/lib/grading.ts only.
import { createHash } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { addDays, isIsoDate } from "@/lib/dates";
import { bandFor, gpa, isPass, round2, sumCredits, weightedPercent, type Band, type ScoredItem } from "@/lib/grading";
import { computeRate, type Mark } from "./attendance";
import { audit } from "./audit";

const uuid = z.string().uuid();
const isoDate = z.string().refine(isIsoDate, "v.date");
const optUuid = z
  .union([z.literal(""), z.string().uuid()])
  .nullable()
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
const reqText = (max: number, key = "v.required") => z.string().trim().min(1, key).max(max).transform((v) => v.normalize("NFC"));
const optNum = (min: number, max: number) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().min(min, "v.invalid").max(max, "v.invalid")])
    .optional()
    .transform((v) => (v === "" || v === null || v === undefined ? null : v));

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

// ───────────── Access helpers ─────────────

function assertManage(ctx: WorkspaceCtx, campusId: string) {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  if (!inCampusScope(ctx, "progression.manage", campusId)) throw forbidden();
}

/** Staff who may read any learner's final results on a campus. */
function staffReads(ctx: WorkspaceCtx, campusId: string): boolean {
  return (can(ctx, "progression.manage") && inCampusScope(ctx, "progression.manage", campusId)) || (can(ctx, "grades.view") && inCampusScope(ctx, "grades.view", campusId));
}

export type ResultsAccess = "staff" | "self" | "guardian";

/** How the caller may see a learner's results, or null (callers answer 404). */
export async function resultsAccess(ctx: WorkspaceCtx, personId: string, tx: Queryable): Promise<ResultsAccess | null> {
  const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [personId]);
  if (!sp) return null;
  if (staffReads(ctx, sp.campus_id)) return "staff";
  if (ctx.isStudent && ctx.personId === personId) return "self";
  if (ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewResults)) return "guardian";
  return null;
}

// ───────────── Sections and schemes ─────────────

interface SectionInfo {
  id: string;
  name: string;
  kind: string;
  campus_id: string;
  campus_name: string;
  period_id: string | null;
  period_name: string | null;
  course_id: string | null;
  course_name: string | null;
  course_code: string | null;
  credits: string | null;
  program_id: string | null;
  grading_scheme_id: string | null;
  window_start: string | null;
  window_end: string | null;
  archived_at: Date | null;
}

async function loadSection(tx: Queryable, sectionId: string): Promise<SectionInfo | null> {
  if (!uuid.safeParse(sectionId).success) return null;
  return one<SectionInfo>(
    tx,
    `select s.id, s.name, s.kind, s.campus_id, c.name as campus_name, s.period_id, ap.name as period_name, s.course_id, co.name as course_name,
            co.code as course_code, co.credits, s.program_id, s.grading_scheme_id,
            coalesce(s.start_date, ap.start_date) as window_start, coalesce(s.end_date, ap.end_date) as window_end, s.archived_at
       from sections s join campuses c on c.id=s.campus_id left join academic_periods ap on ap.id=s.period_id
       left join courses co on co.id=s.course_id where s.id=$1`,
    [sectionId],
  );
}

export interface SchemeInfo {
  id: string;
  name: string;
  passPercent: number;
  bands: Band[];
}

async function loadScheme(tx: Queryable, schemeId: string | null): Promise<SchemeInfo | null> {
  const s = schemeId
    ? await one<{ id: string; name: string; pass_percent: string }>(tx, "select id, name, pass_percent from grading_schemes where id=$1", [schemeId])
    : await one<{ id: string; name: string; pass_percent: string }>(tx, "select id, name, pass_percent from grading_schemes where is_default and archived_at is null limit 1");
  if (!s) return null;
  const bands = await many<{ label: string; min_percent: string; grade_points: string | null; is_passing: boolean }>(
    tx,
    "select label, min_percent, grade_points, is_passing from grade_bands where scheme_id=$1 order by min_percent desc",
    [s.id],
  );
  return {
    id: s.id,
    name: s.name,
    passPercent: Number(s.pass_percent),
    bands: bands.map((b) => ({ label: b.label, minPercent: Number(b.min_percent), gradePoints: num(b.grade_points), isPassing: b.is_passing })),
  };
}

/** The period and its direct children (terms of a year, for example). */
async function periodFamily(tx: Queryable, periodId: string | null): Promise<string[]> {
  if (!periodId) return [];
  return (await many<{ id: string }>(tx, "select id from academic_periods where id=$1 or parent_id=$1", [periodId])).map((r) => r.id);
}

// ───────────── Section list (index) ─────────────

export interface ProgressionSectionRow {
  id: string;
  name: string;
  kind: string;
  campus_name: string;
  period_id: string | null;
  period_name: string | null;
  course_name: string | null;
  course_code: string | null;
  enrolled: number;
  published: number;
  unpublished: number;
  finals: number;
  last_finalized_at: Date | null;
}

export async function listProgressionSections(ctx: WorkspaceCtx, f: { periodId?: string } = {}): Promise<ProgressionSectionRow[]> {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  const scope = campusScope(ctx, "progression.manage");
  const periodId = f.periodId && uuid.safeParse(f.periodId).success ? f.periodId : null;
  return ctxTx(ctx, (tx) =>
    many<ProgressionSectionRow>(
      tx,
      `select s.id, s.name, s.kind, c.name as campus_name, s.period_id, ap.name as period_name, co.name as course_name, co.code as course_code,
              (select count(distinct e.person_id)::int from enrollments e where e.section_id=s.id and (e.end_date is null or e.end_date >= $2)) as enrolled,
              (select count(*)::int from assessments a where a.section_id=s.id and a.archived_at is null and a.results_status='published') as published,
              (select count(*)::int from assessments a where a.section_id=s.id and a.archived_at is null and a.results_status<>'published') as unpublished,
              (select count(*)::int from course_results r where r.section_id=s.id and r.status='final') as finals,
              (select max(r.finalized_at) from course_results r where r.section_id=s.id) as last_finalized_at
         from sections s join campuses c on c.id=s.campus_id left join academic_periods ap on ap.id=s.period_id left join courses co on co.id=s.course_id
        where s.archived_at is null and ($1::uuid[] is null or s.campus_id = any($1))
          and ($3::uuid is null or s.period_id=$3 or s.period_id in (select id from academic_periods where parent_id=$3))
        order by ap.start_date desc nulls last, c.name, co.code nulls first, s.name`,
      [scope, ctx.today, periodId],
    ),
  );
}

// ───────────── Finalize ─────────────

export interface FinalizeLine {
  personId: string;
  displayName: string;
  studentNumber: string;
  leftOn: string | null;
  counted: number;
  percent: number | null;
  band: string | null;
  gradePoints: number | null;
  passed: boolean | null;
  creditsAttempted: number | null;
  creditsEarned: number | null;
  current: { id: string; percent: number | null; band: string | null; passed: boolean | null; source: string } | null;
  /** True when confirming would write a new row for this learner. */
  changes: boolean;
}

export interface FinalizePreview {
  section: SectionInfo;
  scheme: { id: string; name: string; passPercent: number; hasBands: boolean } | null;
  published: number;
  unpublished: number;
  lines: FinalizeLine[];
  noResults: number;
  toWrite: number;
  fingerprint: string;
}

async function computePreview(tx: Queryable, s: SectionInfo): Promise<FinalizePreview> {
  const scheme = await loadScheme(tx, s.grading_scheme_id);
  const assessments = await many<{ id: string; max_score: string; weight: string; results_status: string }>(
    tx,
    "select id, max_score, weight, results_status from assessments where section_id=$1 and archived_at is null",
    [s.id],
  );
  const published = assessments.filter((a) => a.results_status === "published");
  const results = published.length
    ? await many<{ assessment_id: string; person_id: string; score: string | null; mark: ScoredItem["mark"] }>(
        tx,
        "select assessment_id, person_id, score, mark from assessment_results where assessment_id = any($1::uuid[])",
        [published.map((a) => a.id)],
      )
    : [];
  const byPerson = new Map<string, Map<string, (typeof results)[number]>>();
  for (const r of results) {
    if (!byPerson.has(r.person_id)) byPerson.set(r.person_id, new Map());
    byPerson.get(r.person_id)!.set(r.assessment_id, r);
  }
  // Everyone enrolled at any point while the section ran (cancelled-before-start rows excluded).
  const learners = await many<{ person_id: string; display_name: string; student_number: string; left_on: string | null }>(
    tx,
    `select e.person_id, p.display_name, sp.student_number,
            case when bool_or(e.end_date is null) then null else max(e.end_date) end as left_on
       from enrollments e join people p on p.id=e.person_id join student_profiles sp on sp.person_id=e.person_id
      where e.section_id=$1 and (e.end_date is null or e.end_date >= e.start_date)
        and ($2::date is null or e.end_date is null or e.end_date >= $2)
        and ($3::date is null or e.start_date <= $3)
      group by e.person_id, p.display_name, sp.student_number
      order by p.display_name`,
    [s.id, s.window_start, s.window_end],
  );
  const currents = await many<{ id: string; person_id: string; percent: string | null; band_label: string | null; grade_points: string | null; credits_attempted: string | null; credits_earned: string | null; passed: boolean | null; source: string }>(
    tx,
    "select id, person_id, percent, band_label, grade_points, credits_attempted, credits_earned, passed, source from course_results where section_id=$1 and status='final'",
    [s.id],
  );
  const curBy = new Map(currents.map((c) => [c.person_id, c]));
  const credits = num(s.credits);
  const lines: FinalizeLine[] = learners.map((l) => {
    const mine = byPerson.get(l.person_id);
    const items: ScoredItem[] = published.map((a) => {
      const r = mine?.get(a.id);
      return { score: r ? num(r.score) : null, maxScore: Number(a.max_score), weight: Number(a.weight), mark: r ? r.mark : "graded" };
    });
    const counted = published.filter((a) => mine?.has(a.id)).length;
    const percent = scheme ? weightedPercent(items) : null;
    const band = scheme ? bandFor(percent, scheme.bands) : null;
    const passed = scheme ? isPass(percent, scheme.passPercent, scheme.bands) : null;
    const attempted = percent === null ? null : credits;
    const earned = percent === null || credits === null ? null : passed ? credits : 0;
    const c = curBy.get(l.person_id);
    const current = c ? { id: c.id, percent: num(c.percent), band: c.band_label, passed: c.passed, source: c.source } : null;
    const same =
      !!c &&
      c.source === "computed" &&
      num(c.percent) === percent &&
      (c.band_label ?? null) === (band?.label ?? null) &&
      num(c.grade_points) === (band?.gradePoints ?? null) &&
      num(c.credits_attempted) === attempted &&
      num(c.credits_earned) === earned &&
      c.passed === passed;
    return {
      personId: l.person_id,
      displayName: l.display_name,
      studentNumber: l.student_number,
      leftOn: l.left_on,
      counted,
      percent,
      band: band?.label ?? null,
      gradePoints: band?.gradePoints ?? null,
      passed,
      creditsAttempted: attempted,
      creditsEarned: earned,
      current,
      // A registrar's manual or transfer entry is never replaced by recalculation; withdraw it first.
      changes: percent !== null && !same && (!c || c.source === "computed"),
    };
  });
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([scheme?.id ?? null, lines.map((l) => [l.personId, l.percent, l.band, l.gradePoints, l.passed, l.creditsAttempted, l.current?.id ?? null])]))
    .digest("hex")
    .slice(0, 32);
  return {
    section: s,
    scheme: scheme ? { id: scheme.id, name: scheme.name, passPercent: scheme.passPercent, hasBands: scheme.bands.length > 0 } : null,
    published: published.length,
    unpublished: assessments.length - published.length,
    lines,
    noResults: lines.filter((l) => l.percent === null).length,
    toWrite: lines.filter((l) => l.changes).length,
    fingerprint,
  };
}

/** What finalizing would write, per learner. Nothing is saved. */
export async function previewFinalize(ctx: WorkspaceCtx, sectionId: string): Promise<FinalizePreview> {
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, sectionId);
    if (!s) throw notFound();
    assertManage(ctx, s.campus_id);
    return computePreview(tx, s);
  });
}

/**
 * Write final course results for a section. Recomputed on the server; when the data changed since
 * the preview (fingerprint differs) the registrar is asked to review again. Rows that would not
 * change are left alone; changed ones get a new row that supersedes the old one.
 */
export async function finalizeSection(ctx: WorkspaceCtx, input: unknown): Promise<{ written: number; unchanged: number; skipped: number }> {
  const d = parse(z.object({ sectionId: uuid, fingerprint: z.string().optional() }), input);
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, d.sectionId);
    if (!s) throw notFound();
    assertManage(ctx, s.campus_id);
    // Serialise concurrent finalizations of the same section.
    await tx.query("select id from sections where id=$1 for update", [s.id]);
    const p = await computePreview(tx, s);
    if (!p.scheme) throw conflict("progression.error.noScheme");
    if (d.fingerprint && d.fingerprint !== p.fingerprint) throw conflict("progression.error.previewChanged");
    const title = s.course_name ? `${s.course_code ? `${s.course_code} ` : ""}${s.course_name}` : s.name;
    let written = 0;
    for (const l of p.lines) {
      if (!l.changes || l.percent === null) continue;
      if (l.current) await tx.query("update course_results set status='superseded' where id=$1 and status='final'", [l.current.id]);
      await tx.query(
        `insert into course_results (institution_id, person_id, section_id, course_id, period_id, title, percent, band_label, grade_points,
            credits_attempted, credits_earned, passed, source, status, supersedes_id, finalized_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'computed','final',$13,$14)`,
        [ctx.institution.id, l.personId, s.id, s.course_id, s.period_id, title, l.percent, l.band, l.gradePoints, l.creditsAttempted, l.creditsEarned, l.passed, l.current?.id ?? null, ctx.user.id],
      );
      written++;
    }
    const unchanged = p.lines.filter((l) => l.percent !== null && !l.changes).length;
    await audit(tx, ctx.institution.id, "course_results.finalized", "section", s.id, { written, unchanged, skipped: p.noResults, published: p.published, unpublished: p.unpublished, schemeId: p.scheme.id });
    return { written, unchanged, skipped: p.noResults };
  });
}

export interface CourseResultRow {
  id: string;
  person_id: string;
  display_name: string;
  student_number: string;
  title: string;
  percent: number | null;
  band_label: string | null;
  grade_points: number | null;
  credits_attempted: number | null;
  credits_earned: number | null;
  passed: boolean | null;
  source: string;
  status: string;
  supersedes_id: string | null;
  note: string | null;
  finalized_by_name: string | null;
  finalized_at: Date;
  period_id: string | null;
  period_name: string | null;
}

const RESULT_SELECT = `
  select r.id, r.person_id, p.display_name, sp.student_number, r.title, r.percent, r.band_label, r.grade_points, r.credits_attempted, r.credits_earned,
         r.passed, r.source, r.status, r.supersedes_id, r.note, u.display_name as finalized_by_name, r.finalized_at, r.period_id, ap.name as period_name, ap.start_date as period_start
    from course_results r join people p on p.id=r.person_id join student_profiles sp on sp.person_id=r.person_id
    left join users u on u.id=r.finalized_by left join academic_periods ap on ap.id=r.period_id`;

function numericRow<T extends object>(r: T): T {
  const out = { ...r } as Record<string, unknown>;
  for (const k of ["percent", "grade_points", "credits_attempted", "credits_earned"]) if (k in out) out[k] = num(out[k]);
  return out as T;
}

/** Every result row of a section, including superseded and withdrawn ones (history). */
export async function sectionResults(ctx: WorkspaceCtx, sectionId: string): Promise<CourseResultRow[]> {
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, sectionId);
    if (!s) throw notFound();
    if (!staffReads(ctx, s.campus_id)) throw notFound();
    const rows = await many<CourseResultRow>(tx, `${RESULT_SELECT} where r.section_id=$1 order by p.display_name, r.finalized_at desc`, [sectionId]);
    return rows.map(numericRow);
  });
}

const manualSchema = z.object({
  personId: uuid,
  source: z.enum(["manual", "transfer"]),
  title: reqText(160),
  sectionId: optUuid,
  courseId: optUuid,
  periodId: optUuid,
  percent: optNum(0, 100),
  bandLabel: optText(40),
  gradePoints: optNum(0, 20),
  creditsAttempted: optNum(0, 60),
  creditsEarned: optNum(0, 60),
  passed: z.enum(["yes", "no", ""]).optional(),
  note: reqText(500, "progression.error.noteRequired"),
});

/**
 * Record a result that does not come from the gradebook (transfer credit, a recognised prior
 * course, a registrar's corrected entry). A note is required. If it is for a section that already
 * has a final result, the old one is superseded, never overwritten.
 */
export async function addManualResult(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  const d = parse(manualSchema, input);
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [d.personId]);
    if (!sp) throw notFound();
    assertManage(ctx, sp.campus_id);
    let courseId = d.courseId;
    let periodId = d.periodId;
    let schemeId: string | null = null;
    if (d.sectionId) {
      const s = await loadSection(tx, d.sectionId);
      if (!s) throw invalid({ sectionId: "v.invalid" });
      if (!inCampusScope(ctx, "progression.manage", s.campus_id)) throw forbidden();
      courseId = courseId ?? s.course_id;
      periodId = periodId ?? s.period_id;
      schemeId = s.grading_scheme_id;
    }
    if (courseId && !(await one(tx, "select 1 from courses where id=$1", [courseId]))) throw invalid({ courseId: "v.invalid" });
    if (periodId && !(await one(tx, "select 1 from academic_periods where id=$1", [periodId]))) throw invalid({ periodId: "v.invalid" });
    let band = d.bandLabel;
    let points = d.gradePoints;
    let passed: boolean | null = d.passed === "yes" ? true : d.passed === "no" ? false : null;
    if (d.percent !== null && (band === null || passed === null)) {
      const scheme = await loadScheme(tx, schemeId);
      if (scheme) {
        const b = bandFor(d.percent, scheme.bands);
        if (band === null && b) {
          band = b.label;
          if (points === null) points = b.gradePoints;
        }
        if (passed === null) passed = isPass(d.percent, scheme.passPercent, scheme.bands);
      }
    }
    let attempted = d.creditsAttempted;
    if (attempted === null && courseId) attempted = num((await one<{ credits: string | null }>(tx, "select credits from courses where id=$1", [courseId]))?.credits);
    const earned = d.creditsEarned ?? (attempted === null ? null : passed === false ? 0 : attempted);
    let supersedes: string | null = null;
    if (d.sectionId) {
      const cur = await one<{ id: string }>(tx, "select id from course_results where person_id=$1 and section_id=$2 and status='final' for update", [d.personId, d.sectionId]);
      if (cur) {
        await tx.query("update course_results set status='superseded' where id=$1", [cur.id]);
        supersedes = cur.id;
      }
    }
    const r = await one<{ id: string }>(
      tx,
      `insert into course_results (institution_id, person_id, section_id, course_id, period_id, title, percent, band_label, grade_points,
          credits_attempted, credits_earned, passed, source, status, supersedes_id, note, finalized_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'final',$14,$15,$16) returning id`,
      [ctx.institution.id, d.personId, d.sectionId, courseId, periodId, d.title, d.percent, band, points, attempted, earned, passed, d.source, supersedes, d.note, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "course_result.manual", "person", d.personId, { resultId: r!.id, source: d.source, supersedes });
    return r!;
  });
}

/** Withdraw a final result. The row is kept (status 'withdrawn'); the reason is recorded. */
export async function withdrawResult(ctx: WorkspaceCtx, input: unknown) {
  const d = parse(z.object({ resultId: uuid, reason: reqText(300, "progression.error.reasonRequired") }), input);
  assertModule(ctx, "progression");
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ person_id: string; status: string; campus_id: string }>(
      tx,
      "select r.person_id, r.status, sp.campus_id from course_results r join student_profiles sp on sp.person_id=r.person_id where r.id=$1 for update of r",
      [d.resultId],
    );
    if (!r) throw notFound();
    assertManage(ctx, r.campus_id);
    if (r.status !== "final") throw conflict("progression.error.notFinal");
    // The reason is appended to the note so it travels with the record (see report: schema change wanted).
    await tx.query("update course_results set status='withdrawn', note = concat_ws(E'\\n', note, $2::text) where id=$1", [d.resultId, d.reason]);
    await audit(tx, ctx.institution.id, "course_result.withdrawn", "person", r.person_id, { resultId: d.resultId, reason: d.reason });
  });
}

// ───────────── Report cards ─────────────

export interface ReportCardLine {
  title: string;
  percent: number | null;
  band: string | null;
  points: number | null;
  creditsAttempted: number | null;
  creditsEarned: number | null;
  passed: boolean | null;
  source: string;
}

export interface ReportCardSnapshot {
  institution: string;
  learner: { name: string; localName: string | null; studentNumber: string };
  period: { id: string; name: string; kind: string; startDate: string; endDate: string };
  lines: ReportCardLine[];
  attendance: { present: number; late: number; absent: number; excused: number; attended: number; eligible: number; rate: number | null };
  gpa: number | null;
  creditsAttempted: number;
  creditsEarned: number;
  comment: string | null;
  generatedOn: string;
}

async function buildSnapshot(tx: Queryable, ctx: WorkspaceCtx, personId: string, periodId: string, comment: string | null): Promise<ReportCardSnapshot> {
  const learner = await one<{ display_name: string; local_name: string | null; student_number: string }>(
    tx,
    "select p.display_name, p.local_name, sp.student_number from people p join student_profiles sp on sp.person_id=p.id where p.id=$1",
    [personId],
  );
  const period = await one<{ id: string; name: string; kind: string; start_date: string; end_date: string }>(tx, "select id, name, kind, start_date, end_date from academic_periods where id=$1", [periodId]);
  if (!learner || !period) throw notFound();
  const ids = await periodFamily(tx, periodId);
  const rows = await many<{ title: string; percent: string | null; band_label: string | null; grade_points: string | null; credits_attempted: string | null; credits_earned: string | null; passed: boolean | null; source: string }>(
    tx,
    "select title, percent, band_label, grade_points, credits_attempted, credits_earned, passed, source from course_results where person_id=$1 and status='final' and period_id = any($2::uuid[]) order by title",
    [personId, ids],
  );
  const lines: ReportCardLine[] = rows.map((r) => ({
    title: r.title,
    percent: num(r.percent),
    band: r.band_label,
    points: num(r.grade_points),
    creditsAttempted: num(r.credits_attempted),
    creditsEarned: num(r.credits_earned),
    passed: r.passed,
    source: r.source,
  }));
  const marks = await many<{ status: Mark | null }>(
    tx,
    `select ae.status from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
       join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled'
      where ae.person_id=$1 and cs.date between $2 and $3`,
    [personId, period.start_date, period.end_date],
  );
  const rate = computeRate(marks.map((m) => m.status));
  const credit = lines.map((l) => ({ gradePoints: l.points, creditsAttempted: l.creditsAttempted, creditsEarned: l.creditsEarned }));
  return {
    institution: ctx.institution.name,
    learner: { name: learner.display_name, localName: learner.local_name, studentNumber: learner.student_number },
    period: { id: period.id, name: period.name, kind: period.kind, startDate: period.start_date, endDate: period.end_date },
    lines,
    attendance: { present: rate.present, late: rate.late, absent: rate.absent, excused: rate.excused, attended: rate.attended, eligible: rate.eligible, rate: rate.rate === null ? null : round2(rate.rate * 100) },
    gpa: gpa(credit),
    creditsAttempted: sumCredits(credit, "creditsAttempted"),
    creditsEarned: sumCredits(credit, "creditsEarned"),
    comment,
    generatedOn: ctx.today,
  };
}

async function upsertDraft(tx: Queryable, ctx: WorkspaceCtx, personId: string, periodId: string, comment: string | null): Promise<{ id: string; status: "created" | "updated" | "published" }> {
  const cur = await one<{ id: string; status: string; comment: string | null }>(
    tx,
    "select id, status, comment from report_cards where person_id=$1 and period_id=$2 and status<>'withdrawn' for update",
    [personId, periodId],
  );
  if (cur?.status === "published") return { id: cur.id, status: "published" };
  const useComment = comment ?? cur?.comment ?? null;
  const snap = await buildSnapshot(tx, ctx, personId, periodId, useComment);
  if (cur) {
    await tx.query(
      "update report_cards set snapshot=$2, gpa=$3, credits_earned=$4, comment=$5, generated_by=$6, generated_at=now(), version=version+1 where id=$1",
      [cur.id, JSON.stringify(snap), snap.gpa, snap.creditsEarned, useComment, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "report_card.regenerated", "report_card", cur.id, { personId, periodId });
    return { id: cur.id, status: "updated" };
  }
  const r = await one<{ id: string }>(
    tx,
    "insert into report_cards (institution_id, person_id, period_id, status, snapshot, gpa, credits_earned, comment, generated_by) values ($1,$2,$3,'draft',$4,$5,$6,$7,$8) returning id",
    [ctx.institution.id, personId, periodId, JSON.stringify(snap), snap.gpa, snap.creditsEarned, useComment, ctx.user.id],
  );
  await audit(tx, ctx.institution.id, "report_card.generated", "report_card", r!.id, { personId, periodId });
  return { id: r!.id, status: "created" };
}

/** Generate (or refresh) a learner's draft report card for a period. A published card is never touched. */
export async function generateReportCard(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  const d = parse(z.object({ personId: uuid, periodId: uuid, comment: optText(1000) }), input);
  assertModule(ctx, "progression");
  try {
    return await ctxTx(ctx, async (tx) => {
      const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [d.personId]);
      if (!sp) throw notFound();
      assertManage(ctx, sp.campus_id);
      if (!(await one(tx, "select 1 from academic_periods where id=$1", [d.periodId]))) throw invalid({ periodId: "v.invalid" });
      const r = await upsertDraft(tx, ctx, d.personId, d.periodId, d.comment);
      if (r.status === "published") throw conflict("progression.error.cardPublished");
      return { id: r.id };
    });
  } catch (e) {
    if (isUniqueViolation(e, "report_cards_current_uq")) throw conflict("progression.error.tryAgain");
    throw e;
  }
}

/** Draft report cards for everyone enrolled in a section during the period. Published cards are skipped. */
export async function generateSectionReportCards(ctx: WorkspaceCtx, input: unknown): Promise<{ created: number; updated: number; skipped: number }> {
  const d = parse(z.object({ sectionId: uuid, periodId: uuid }), input);
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, d.sectionId);
    if (!s) throw notFound();
    assertManage(ctx, s.campus_id);
    const p = await one<{ start_date: string; end_date: string }>(tx, "select start_date, end_date from academic_periods where id=$1", [d.periodId]);
    if (!p) throw invalid({ periodId: "v.invalid" });
    const people = await many<{ person_id: string }>(
      tx,
      `select distinct e.person_id from enrollments e join student_profiles sp on sp.person_id=e.person_id
        where e.section_id=$1 and e.start_date <= $3 and (e.end_date is null or e.end_date >= $2) and (e.end_date is null or e.end_date >= e.start_date)`,
      [s.id, p.start_date, p.end_date],
    );
    const out = { created: 0, updated: 0, skipped: 0 };
    for (const x of people) {
      const r = await upsertDraft(tx, ctx, x.person_id, d.periodId, null);
      if (r.status === "published") out.skipped++;
      else out[r.status]++;
    }
    await audit(tx, ctx.institution.id, "report_cards.bulk_generated", "section", s.id, { periodId: d.periodId, ...out });
    return out;
  });
}

export interface ReportCardRow {
  id: string;
  person_id: string;
  display_name: string;
  student_number: string;
  period_id: string;
  period_name: string;
  status: "draft" | "published" | "withdrawn";
  gpa: number | null;
  credits_earned: number | null;
  generated_at: Date;
  published_at: Date | null;
  version: number;
}

const CARD_SELECT = `
  select rc.id, rc.person_id, p.display_name, sp.student_number, rc.period_id, ap.name as period_name, rc.status, rc.gpa, rc.credits_earned,
         rc.generated_at, rc.published_at, rc.version
    from report_cards rc join people p on p.id=rc.person_id join student_profiles sp on sp.person_id=rc.person_id
    join academic_periods ap on ap.id=rc.period_id`;

/** Staff list of report cards in campus scope. */
export async function listReportCards(ctx: WorkspaceCtx, f: { periodId?: string; sectionId?: string; status?: string; personId?: string } = {}): Promise<ReportCardRow[]> {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  const scope = campusScope(ctx, "progression.manage");
  const ok = (v?: string) => (v && uuid.safeParse(v).success ? v : null);
  const status = f.status && ["draft", "published", "withdrawn"].includes(f.status) ? f.status : null;
  return ctxTx(ctx, async (tx) =>
    (
      await many<ReportCardRow>(
        tx,
        `${CARD_SELECT}
          where ($1::uuid[] is null or sp.campus_id = any($1)) and ($2::uuid is null or rc.period_id=$2)
            and ($3::uuid is null or exists (select 1 from enrollments e where e.person_id=rc.person_id and e.section_id=$3))
            and ($4::text is null or rc.status=$4) and ($5::uuid is null or rc.person_id=$5)
          order by ap.start_date desc, p.display_name, rc.generated_at desc limit 500`,
        [scope, ok(f.periodId), ok(f.sectionId), status, ok(f.personId)],
      )
    ).map(numericRow),
  );
}

/** Counts of report cards per period (index page). */
export async function reportCardPeriods(ctx: WorkspaceCtx) {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  const scope = campusScope(ctx, "progression.manage");
  return ctxTx(ctx, (tx) =>
    many<{ period_id: string; period_name: string; kind: string; start_date: string; drafts: number; published: number; withdrawn: number }>(
      tx,
      `select ap.id as period_id, ap.name as period_name, ap.kind, ap.start_date,
              count(rc.id) filter (where rc.status='draft')::int as drafts,
              count(rc.id) filter (where rc.status='published')::int as published,
              count(rc.id) filter (where rc.status='withdrawn')::int as withdrawn
         from academic_periods ap
         left join report_cards rc on rc.period_id=ap.id and ($1::uuid[] is null or rc.person_id in (select person_id from student_profiles where campus_id = any($1)))
        group by ap.id order by ap.start_date desc, ap.parent_id nulls first, ap.name`,
      [scope],
    ),
  );
}

export interface ReportCardView extends ReportCardRow {
  snapshot: ReportCardSnapshot;
  comment: string | null;
  withdrawn_reason: string | null;
  generated_by_name: string | null;
  published_by_name: string | null;
  access: ResultsAccess;
}

/** One report card. Learners and guardians (with results visibility) see published cards only. */
export async function getReportCard(ctx: WorkspaceCtx, id: string): Promise<ReportCardView> {
  assertModule(ctx, "progression");
  if (!uuid.safeParse(id).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await one<Omit<ReportCardView, "access">>(
      tx,
      `select rc.id, rc.person_id, p.display_name, sp.student_number, rc.period_id, ap.name as period_name, rc.status, rc.gpa, rc.credits_earned,
              rc.generated_at, rc.published_at, rc.version, rc.snapshot, rc.comment, rc.withdrawn_reason, g.display_name as generated_by_name, pb.display_name as published_by_name
         from report_cards rc join people p on p.id=rc.person_id join student_profiles sp on sp.person_id=rc.person_id
         join academic_periods ap on ap.id=rc.period_id left join users g on g.id=rc.generated_by left join users pb on pb.id=rc.published_by
        where rc.id=$1`,
      [id],
    );
    if (!r) throw notFound();
    const access = await resultsAccess(ctx, r.person_id, tx);
    if (!access) throw notFound();
    if (access !== "staff" && r.status !== "published") throw notFound();
    return { ...numericRow(r), access };
  });
}

/** Published report cards of one learner (for the learner, their guardians and staff). */
export async function publishedReportCards(ctx: WorkspaceCtx, personId: string) {
  assertModule(ctx, "progression");
  if (!uuid.safeParse(personId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    if (!(await resultsAccess(ctx, personId, tx))) throw notFound();
    return (await many<ReportCardRow>(tx, `${CARD_SELECT} where rc.person_id=$1 and rc.status='published' order by ap.start_date desc`, [personId])).map(numericRow);
  });
}

export async function publishReportCard(ctx: WorkspaceCtx, input: unknown) {
  const d = parse(z.object({ id: uuid, version: z.coerce.number().int().optional() }), input);
  assertModule(ctx, "progression");
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ person_id: string; status: string; version: number; campus_id: string }>(
      tx,
      "select rc.person_id, rc.status, rc.version, sp.campus_id from report_cards rc join student_profiles sp on sp.person_id=rc.person_id where rc.id=$1 for update of rc",
      [d.id],
    );
    if (!r) throw notFound();
    assertManage(ctx, r.campus_id);
    if (r.status !== "draft") throw conflict("progression.error.cardNotDraft");
    if (d.version !== undefined && d.version !== r.version) throw conflict("progression.error.cardChanged");
    await tx.query("update report_cards set status='published', published_by=$2, published_at=now(), version=version+1 where id=$1 and status='draft'", [d.id, ctx.user.id]);
    await audit(tx, ctx.institution.id, "report_card.published", "report_card", d.id, { personId: r.person_id });
  });
}

/** Publish every draft card in scope for a period (optionally one section). */
export async function publishDraftCards(ctx: WorkspaceCtx, input: unknown): Promise<{ published: number }> {
  const d = parse(z.object({ periodId: uuid, sectionId: optUuid }), input);
  const drafts = (await listReportCards(ctx, { periodId: d.periodId, sectionId: d.sectionId ?? undefined, status: "draft" })).map((r) => r.id);
  if (!drafts.length) return { published: 0 };
  return ctxTx(ctx, async (tx) => {
    const scope = campusScope(ctx, "progression.manage");
    const rows = await many<{ id: string }>(
      tx,
      `update report_cards rc set status='published', published_by=$2, published_at=now(), version=version+1
        where rc.id = any($1::uuid[]) and rc.status='draft'
          and ($3::uuid[] is null or rc.person_id in (select person_id from student_profiles where campus_id = any($3)))
        returning rc.id`,
      [drafts, ctx.user.id, scope],
    );
    for (const r of rows) await audit(tx, ctx.institution.id, "report_card.published", "report_card", r.id, { bulk: true });
    return { published: rows.length };
  });
}

/** Withdraw a card with a reason. It stays on record; a new draft can then be generated. */
export async function withdrawReportCard(ctx: WorkspaceCtx, input: unknown) {
  const d = parse(z.object({ id: uuid, reason: reqText(300, "progression.error.reasonRequired") }), input);
  assertModule(ctx, "progression");
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ person_id: string; status: string; campus_id: string }>(
      tx,
      "select rc.person_id, rc.status, sp.campus_id from report_cards rc join student_profiles sp on sp.person_id=rc.person_id where rc.id=$1 for update of rc",
      [d.id],
    );
    if (!r) throw notFound();
    assertManage(ctx, r.campus_id);
    if (r.status === "withdrawn") throw conflict("progression.error.cardWithdrawn");
    await tx.query("update report_cards set status='withdrawn', withdrawn_reason=$2, version=version+1 where id=$1", [d.id, d.reason]);
    await audit(tx, ctx.institution.id, "report_card.withdrawn", "report_card", d.id, { personId: r.person_id, from: r.status, reason: d.reason });
  });
}

// ───────────── Transcript ─────────────

export interface TranscriptResult {
  id: string;
  title: string;
  percent: number | null;
  band_label: string | null;
  grade_points: number | null;
  credits_attempted: number | null;
  credits_earned: number | null;
  passed: boolean | null;
  source: string;
}

export interface TranscriptPeriod {
  periodId: string | null;
  name: string | null;
  startDate: string | null;
  results: TranscriptResult[];
  gpa: number | null;
  creditsAttempted: number;
  creditsEarned: number;
}

export interface Transcript {
  institution: string;
  learner: { personId: string; name: string; localName: string | null; studentNumber: string; status: string; campus: string; enrollmentDate: string };
  periods: TranscriptPeriod[];
  cumulative: { gpa: number | null; creditsAttempted: number; creditsEarned: number };
  generatedOn: string;
  access: ResultsAccess;
}

const credit = (r: TranscriptResult) => ({ gradePoints: r.grade_points, creditsAttempted: r.credits_attempted, creditsEarned: r.credits_earned });

/** All current final results of a learner, grouped by period, with per-period and cumulative GPA. */
export async function getTranscript(ctx: WorkspaceCtx, personId: string): Promise<Transcript> {
  assertModule(ctx, "progression");
  if (!uuid.safeParse(personId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const access = await resultsAccess(ctx, personId, tx);
    if (!access) throw notFound();
    const l = await one<{ display_name: string; local_name: string | null; student_number: string; status: string; campus: string; enrollment_date: string }>(
      tx,
      `select p.display_name, p.local_name, sp.student_number, sp.status, c.name as campus, sp.enrollment_date
         from people p join student_profiles sp on sp.person_id=p.id join campuses c on c.id=sp.campus_id where p.id=$1`,
      [personId],
    );
    if (!l) throw notFound();
    const rows = (
      await many<TranscriptResult & { period_id: string | null; period_name: string | null; period_start: string | null }>(
        tx,
        `select r.id, r.title, r.percent, r.band_label, r.grade_points, r.credits_attempted, r.credits_earned, r.passed, r.source,
                r.period_id, ap.name as period_name, ap.start_date as period_start
           from course_results r left join academic_periods ap on ap.id=r.period_id
          where r.person_id=$1 and r.status='final' order by ap.start_date nulls first, r.title`,
        [personId],
      )
    ).map(numericRow);
    const groups = new Map<string, TranscriptPeriod>();
    for (const r of rows) {
      const key = r.period_id ?? "none";
      if (!groups.has(key)) groups.set(key, { periodId: r.period_id, name: r.period_name, startDate: r.period_start, results: [], gpa: null, creditsAttempted: 0, creditsEarned: 0 });
      groups.get(key)!.results.push({
        id: r.id,
        title: r.title,
        percent: r.percent,
        band_label: r.band_label,
        grade_points: r.grade_points,
        credits_attempted: r.credits_attempted,
        credits_earned: r.credits_earned,
        passed: r.passed,
        source: r.source,
      });
    }
    const periods = [...groups.values()].map((g) => {
      const c = g.results.map(credit);
      return { ...g, gpa: gpa(c), creditsAttempted: sumCredits(c, "creditsAttempted"), creditsEarned: sumCredits(c, "creditsEarned") };
    });
    const all = rows.map(credit);
    if (access === "staff") await audit(tx, ctx.institution.id, "transcript.viewed", "person", personId, {});
    return {
      institution: ctx.institution.name,
      learner: { personId, name: l.display_name, localName: l.local_name, studentNumber: l.student_number, status: l.status, campus: l.campus, enrollmentDate: l.enrollment_date },
      periods,
      cumulative: { gpa: gpa(all), creditsAttempted: sumCredits(all, "creditsAttempted"), creditsEarned: sumCredits(all, "creditsEarned") },
      generatedOn: ctx.today,
      access,
    };
  });
}

// ───────────── Promotion ─────────────

export const DECISIONS = ["promote", "repeat", "graduate", "withdraw", "hold"] as const;
export type Decision = (typeof DECISIONS)[number];

export interface PromotionRunRow {
  id: string;
  from_section_id: string;
  from_section_name: string;
  campus_name: string;
  to_period_id: string | null;
  to_period_name: string | null;
  effective_date: string;
  status: "draft" | "applied" | "cancelled";
  note: string | null;
  learners: number;
  created_by_name: string | null;
  created_at: Date;
  applied_by_name: string | null;
  applied_at: Date | null;
}

const RUN_SELECT = `
  select r.id, r.from_section_id, s.name as from_section_name, c.name as campus_name, r.to_period_id, ap.name as to_period_name, r.effective_date, r.status, r.note,
         (select count(*)::int from promotion_decisions d where d.run_id=r.id) as learners,
         cu.display_name as created_by_name, r.created_at, au.display_name as applied_by_name, r.applied_at, s.campus_id
    from promotion_runs r join sections s on s.id=r.from_section_id join campuses c on c.id=s.campus_id
    left join academic_periods ap on ap.id=r.to_period_id left join users cu on cu.id=r.created_by left join users au on au.id=r.applied_by`;

export async function listPromotionRuns(ctx: WorkspaceCtx): Promise<PromotionRunRow[]> {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  const scope = campusScope(ctx, "progression.manage");
  return ctxTx(ctx, (tx) => many<PromotionRunRow>(tx, `${RUN_SELECT} where ($1::uuid[] is null or s.campus_id = any($1)) order by r.created_at desc limit 200`, [scope]));
}

/** Sections a registrar can promote from or into (campus scope, not archived). */
export async function promotionSections(ctx: WorkspaceCtx) {
  assertModule(ctx, "progression");
  assertCan(ctx, "progression.manage");
  const scope = campusScope(ctx, "progression.manage");
  return ctxTx(ctx, (tx) =>
    many<{ id: string; name: string; kind: string; campus_id: string; campus_name: string; period_id: string | null; period_name: string | null; program_id: string | null; program_name: string | null; capacity: number | null; active: number }>(
      tx,
      `select s.id, s.name, s.kind, s.campus_id, c.name as campus_name, s.period_id, ap.name as period_name, s.program_id, pr.name as program_name, s.capacity,
              (select count(*)::int from enrollments e where e.section_id=s.id and e.end_date is null) as active
         from sections s join campuses c on c.id=s.campus_id left join academic_periods ap on ap.id=s.period_id left join programs pr on pr.id=s.program_id
        where s.archived_at is null and ($1::uuid[] is null or s.campus_id = any($1))
        order by (s.kind in ('homeroom','cohort')) desc, ap.start_date desc nulls last, s.name`,
      [scope],
    ),
  );
}

/** Learners a run applies to: open enrollment in the source section, or one closed by the period close. */
async function runCandidates(tx: Queryable, sectionId: string, exceptRunId: string | null = null) {
  return many<{ enrollment_id: string; person_id: string; display_name: string; student_number: string; student_status: string; start_date: string; end_date: string | null }>(
    tx,
    `select * from (
        select distinct on (e.person_id) e.id as enrollment_id, e.person_id, p.display_name, sp.student_number, sp.status as student_status, e.start_date, e.end_date
          from enrollments e join people p on p.id=e.person_id join student_profiles sp on sp.person_id=e.person_id
         where e.section_id=$1 and (e.end_date is null or (e.status='completed' and e.end_reason='period_closed'))
           and not exists (select 1 from promotion_decisions pd join promotion_runs pr on pr.id=pd.run_id
                            where pd.from_enrollment_id=e.id and pr.status='applied' and pd.decision<>'hold' and pr.id is distinct from $2::uuid)
         order by e.person_id, e.start_date desc) x
      order by display_name`,
    [sectionId, exceptRunId],
  );
}

/** Pass flag used for the suggested decision: the section's own final result, else all final results of its period. */
async function passFlags(tx: Queryable, s: SectionInfo, personIds: string[]): Promise<Map<string, boolean | null>> {
  const periods = await periodFamily(tx, s.period_id);
  const rows = await many<{ person_id: string; section_id: string | null; passed: boolean | null }>(
    tx,
    `select person_id, section_id, passed from course_results
      where status='final' and person_id = any($1::uuid[]) and (section_id=$2 or period_id = any($3::uuid[]))`,
    [personIds, s.id, periods],
  );
  const out = new Map<string, boolean | null>();
  for (const id of personIds) {
    const mine = rows.filter((r) => r.person_id === id);
    const own = mine.find((r) => r.section_id === s.id);
    if (own) out.set(id, own.passed);
    else if (mine.length && mine.every((r) => r.passed !== null)) out.set(id, mine.every((r) => r.passed));
    else out.set(id, null);
  }
  return out;
}

async function checkTargetSection(tx: Queryable, ctx: WorkspaceCtx, sectionId: string | null, field: string) {
  if (!sectionId) return null;
  const t = await one<{ id: string; campus_id: string; archived_at: Date | null; program_id: string | null }>(tx, "select id, campus_id, archived_at, program_id from sections where id=$1", [sectionId]);
  if (!t || t.archived_at) throw invalid({ [field]: "v.invalid" });
  if (!inCampusScope(ctx, "progression.manage", t.campus_id)) throw forbidden();
  return t;
}

const createRunSchema = z.object({
  fromSectionId: uuid,
  effectiveDate: isoDate,
  toPeriodId: optUuid,
  promoteSectionId: optUuid,
  repeatSectionId: optUuid,
  note: optText(500),
});

/**
 * Start a draft promotion run with a suggested decision per learner: passed → promote, not passed →
 * repeat, no final result → hold (nobody advances by default without a result).
 */
export async function createPromotionRun(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  const d = parse(createRunSchema, input);
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const s = await loadSection(tx, d.fromSectionId);
    if (!s || s.archived_at) throw notFound();
    assertManage(ctx, s.campus_id);
    if (d.toPeriodId && !(await one(tx, "select 1 from academic_periods where id=$1", [d.toPeriodId]))) throw invalid({ toPeriodId: "v.invalid" });
    const promoteTo = await checkTargetSection(tx, ctx, d.promoteSectionId, "promoteSectionId");
    await checkTargetSection(tx, ctx, d.repeatSectionId, "repeatSectionId");
    await tx.query("select id from sections where id=$1 for update", [s.id]);
    if (await one(tx, "select 1 from promotion_runs where from_section_id=$1 and status='draft'", [s.id])) throw conflict("progression.error.draftExists");
    const candidates = (await runCandidates(tx, s.id)).filter((c) => c.student_status === "active");
    if (!candidates.length) throw conflict("progression.error.noLearners");
    const run = await one<{ id: string }>(
      tx,
      "insert into promotion_runs (institution_id, from_section_id, to_period_id, effective_date, note, created_by) values ($1,$2,$3,$4,$5,$6) returning id",
      [ctx.institution.id, s.id, d.toPeriodId, d.effectiveDate, d.note, ctx.user.id],
    );
    const flags = await passFlags(tx, s, candidates.map((c) => c.person_id));
    // Programme change suggested only when the promotion target belongs to a different programme.
    const promoteProgram = promoteTo?.program_id && promoteTo.program_id !== s.program_id ? promoteTo.program_id : null;
    for (const c of candidates) {
      const passed = flags.get(c.person_id) ?? null;
      const decision: Decision = passed === null ? "hold" : passed ? "promote" : "repeat";
      // On hold the promotion target is kept as a suggestion; it is ignored unless the decision changes.
      const target = decision === "repeat" ? d.repeatSectionId : d.promoteSectionId;
      await tx.query(
        "insert into promotion_decisions (institution_id, run_id, person_id, decision, target_section_id, target_program_id, from_enrollment_id) values ($1,$2,$3,$4,$5,$6,$7)",
        [ctx.institution.id, run!.id, c.person_id, decision, target, decision === "repeat" ? null : promoteProgram, c.enrollment_id],
      );
    }
    await audit(tx, ctx.institution.id, "promotion.created", "promotion_run", run!.id, { fromSectionId: s.id, effectiveDate: d.effectiveDate, learners: candidates.length });
    return run!;
  });
}

export interface DecisionRow {
  id: string;
  person_id: string;
  display_name: string;
  student_number: string;
  decision: Decision;
  target_section_id: string | null;
  target_section_name: string | null;
  target_program_id: string | null;
  target_program_name: string | null;
  note: string | null;
  from_enrollment_id: string | null;
  to_enrollment_id: string | null;
  passed: boolean | null;
}

export interface PromotionRunView {
  run: PromotionRunRow & { campus_id: string; from_program_id: string | null };
  decisions: DecisionRow[];
  /** Target sections that would exceed capacity on the effective date. */
  capacityWarnings: { sectionId: string; name: string; capacity: number; after: number }[];
  missingTargets: number;
}

export async function getPromotionRun(ctx: WorkspaceCtx, runId: string): Promise<PromotionRunView> {
  assertModule(ctx, "progression");
  if (!uuid.safeParse(runId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const run = await one<PromotionRunView["run"]>(tx, `${RUN_SELECT} where r.id=$1`, [runId]);
    if (!run) throw notFound();
    assertCan(ctx, "progression.manage");
    if (!inCampusScope(ctx, "progression.manage", run.campus_id)) throw notFound();
    const s = (await loadSection(tx, run.from_section_id))!;
    run.from_program_id = s.program_id;
    const decisions = await many<Omit<DecisionRow, "passed">>(
      tx,
      `select d.id, d.person_id, p.display_name, sp.student_number, d.decision, d.target_section_id, ts.name as target_section_name,
              d.target_program_id, tp.name as target_program_name, d.note, d.from_enrollment_id, d.to_enrollment_id
         from promotion_decisions d join people p on p.id=d.person_id join student_profiles sp on sp.person_id=d.person_id
         left join sections ts on ts.id=d.target_section_id left join programs tp on tp.id=d.target_program_id
        where d.run_id=$1 order by p.display_name`,
      [runId],
    );
    const flags = await passFlags(tx, s, decisions.map((x) => x.person_id));
    const rows: DecisionRow[] = decisions.map((x) => ({ ...x, passed: flags.get(x.person_id) ?? null }));
    const capacityWarnings: PromotionRunView["capacityWarnings"] = [];
    if (run.status === "draft") {
      const incoming = new Map<string, number>();
      for (const x of rows) if ((x.decision === "promote" || x.decision === "repeat") && x.target_section_id) incoming.set(x.target_section_id, (incoming.get(x.target_section_id) ?? 0) + 1);
      for (const [sid, n] of incoming) {
        const t = await one<{ name: string; capacity: number | null; current: number }>(
          tx,
          `select s.name, s.capacity,
                  (select count(*)::int from enrollments e where e.section_id=s.id and (e.end_date is null or e.end_date >= $2)
                     and not (e.section_id=$3 and e.person_id in (select person_id from promotion_decisions where run_id=$4 and decision<>'hold'))) as current
             from sections s where s.id=$1`,
          [sid, run.effective_date, run.from_section_id, runId],
        );
        if (t && t.capacity !== null && t.current + n > t.capacity) capacityWarnings.push({ sectionId: sid, name: t.name, capacity: t.capacity, after: t.current + n });
      }
    }
    return { run, decisions: rows, capacityWarnings, missingTargets: rows.filter((x) => (x.decision === "promote" || x.decision === "repeat") && !x.target_section_id).length };
  });
}

const decisionSchema = z.object({
  personId: uuid,
  decision: z.enum(DECISIONS),
  targetSectionId: optUuid,
  targetProgramId: optUuid,
  note: optText(300),
});

/** Change decisions of a draft run. Only learners already in the run can be changed. */
export async function saveDecisions(ctx: WorkspaceCtx, input: unknown): Promise<{ saved: number }> {
  const d = parse(z.object({ runId: uuid, decisions: z.array(decisionSchema).max(2000) }), input);
  assertModule(ctx, "progression");
  return ctxTx(ctx, async (tx) => {
    const run = await one<{ status: string; campus_id: string }>(
      tx,
      "select r.status, s.campus_id from promotion_runs r join sections s on s.id=r.from_section_id where r.id=$1 for update of r",
      [d.runId],
    );
    if (!run) throw notFound();
    assertManage(ctx, run.campus_id);
    if (run.status !== "draft") throw conflict("progression.error.runNotDraft");
    const checked = new Set<string>();
    let saved = 0;
    for (const x of d.decisions) {
      const needsTarget = x.decision === "promote" || x.decision === "repeat";
      const target = needsTarget ? x.targetSectionId : null;
      if (target && !checked.has(target)) {
        await checkTargetSection(tx, ctx, target, `decisions.${x.personId}`);
        checked.add(target);
      }
      const program = x.decision === "promote" || x.decision === "repeat" ? x.targetProgramId : null;
      if (program && !(await one(tx, "select 1 from programs where id=$1", [program]))) throw invalid({ [`decisions.${x.personId}`]: "v.invalid" });
      const r = await many(
        tx,
        "update promotion_decisions set decision=$3, target_section_id=$4, target_program_id=$5, note=$6 where run_id=$1 and person_id=$2 returning id",
        [d.runId, x.personId, x.decision, target, program, x.note],
      );
      saved += r.length;
    }
    await audit(tx, ctx.institution.id, "promotion.decisions_saved", "promotion_run", d.runId, { saved });
    return { saved };
  });
}

export async function cancelPromotionRun(ctx: WorkspaceCtx, input: unknown) {
  const d = parse(z.object({ runId: uuid }), input);
  assertModule(ctx, "progression");
  await ctxTx(ctx, async (tx) => {
    const run = await one<{ status: string; campus_id: string }>(tx, "select r.status, s.campus_id from promotion_runs r join sections s on s.id=r.from_section_id where r.id=$1 for update of r", [d.runId]);
    if (!run) throw notFound();
    assertManage(ctx, run.campus_id);
    if (run.status !== "draft") throw conflict("progression.error.runNotDraft");
    await tx.query("update promotion_runs set status='cancelled' where id=$1 and status='draft'", [d.runId]);
    await audit(tx, ctx.institution.id, "promotion.cancelled", "promotion_run", d.runId, {});
  });
}

/**
 * Apply a run in one transaction. Old enrollments end the day before the effective date (kept, not
 * deleted); promote/repeat open new enrollments; graduate/withdraw also change the learner's
 * status. The run can be applied once only: the status flip is guarded and the whole run rolls back
 * on any error.
 */
export async function applyPromotionRun(ctx: WorkspaceCtx, input: unknown): Promise<{ promoted: number; repeated: number; graduated: number; withdrawn: number; held: number; warnings: string[] }> {
  const d = parse(z.object({ runId: uuid }), input);
  assertModule(ctx, "progression");
  try {
    return await ctxTx(ctx, async (tx) => {
      const run = await one<{ status: string; campus_id: string; from_section_id: string; effective_date: string }>(
        tx,
        "select r.status, s.campus_id, r.from_section_id, r.effective_date from promotion_runs r join sections s on s.id=r.from_section_id where r.id=$1 for update of r",
        [d.runId],
      );
      if (!run) throw notFound();
      assertManage(ctx, run.campus_id);
      if (run.status !== "draft") throw conflict("progression.error.alreadyApplied");
      const flipped = await many(tx, "update promotion_runs set status='applied', applied_by=$2, applied_at=now() where id=$1 and status='draft' returning id", [d.runId, ctx.user.id]);
      if (!flipped.length) throw conflict("progression.error.alreadyApplied");

      const eff = run.effective_date;
      const dayBefore = addDays(eff, -1);
      const decisions = await many<{ id: string; person_id: string; decision: Decision; target_section_id: string | null; target_program_id: string | null }>(
        tx,
        "select id, person_id, decision, target_section_id, target_program_id from promotion_decisions where run_id=$1",
        [d.runId],
      );
      const missing = decisions.filter((x) => (x.decision === "promote" || x.decision === "repeat") && !x.target_section_id).length;
      if (missing) throw conflict("progression.error.missingTargets", { count: missing });
      const candidates = new Map((await runCandidates(tx, run.from_section_id, d.runId)).map((c) => [c.person_id, c]));
      const out = { promoted: 0, repeated: 0, graduated: 0, withdrawn: 0, held: 0, warnings: [] as string[] };
      const checkedTargets = new Map<string, { name: string; capacity: number | null }>();
      // Lock the target classes, in one fixed order, so that free places can't be given away twice.
      const targets = [...new Set(decisions.flatMap((x) => x.target_section_id ?? []))];
      await tx.query("select id from sections where id = any($1::uuid[]) order by id for update", [targets]);

      for (const x of decisions) {
        const c = candidates.get(x.person_id);
        if (x.decision === "hold") {
          await tx.query("update promotion_decisions set from_enrollment_id=$2 where id=$1", [x.id, c?.enrollment_id ?? null]);
          out.held++;
          continue;
        }
        if (!c || c.student_status !== "active") throw conflict("progression.error.learnerMoved", { name: c?.display_name ?? "" });

        // Close the source enrollment (only if it is still open on the effective date).
        const endStatus = x.decision === "graduate" ? "graduated" : x.decision === "withdraw" ? "withdrawn" : "completed";
        const endReason = x.decision === "promote" ? "promoted" : x.decision === "repeat" ? "repeating" : x.decision === "graduate" ? "graduated" : "withdrawn";
        await tx.query(
          `update enrollments set end_date = greatest(start_date - 1, $2::date), status=$3, end_reason=$4
            where id=$1 and (end_date is null or end_date > $2::date)`,
          [c.enrollment_id, dayBefore, endStatus, endReason],
        );

        let toEnrollment: string | null = null;
        if (x.decision === "promote" || x.decision === "repeat") {
          const tid = x.target_section_id!;
          if (!checkedTargets.has(tid)) {
            const t = await checkTargetSection(tx, ctx, tid, "targetSectionId");
            const info = await one<{ name: string; capacity: number | null }>(tx, "select name, capacity from sections where id=$1", [t!.id]);
            checkedTargets.set(tid, info!);
          }
          const target = checkedTargets.get(tid)!;
          const dup = await one<{ id: string }>(tx, "select id from enrollments where person_id=$1 and section_id=$2 and start_date <= $3 and (end_date is null or end_date >= $3)", [x.person_id, tid, eff]);
          if (dup) {
            toEnrollment = dup.id;
            out.warnings.push(`alreadyEnrolled:${c.display_name}`);
          } else {
            // Same capacity rule as enroll(): full sections block.
            if (target.capacity !== null) {
              const n = (await one<{ n: number }>(tx, "select count(*)::int as n from enrollments where section_id=$1 and (end_date is null or end_date >= $2)", [tid, eff]))!.n;
              if (n >= target.capacity) throw conflict("progression.error.targetFull", { section: target.name, capacity: target.capacity });
            }
            toEnrollment = (await one<{ id: string }>(
              tx,
              "insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
              [ctx.institution.id, x.person_id, tid, eff, ctx.user.id],
            ))!.id;
          }
          if (x.target_program_id) {
            const open = await many<{ id: string; program_id: string }>(tx, "select id, program_id from program_enrollments where person_id=$1 and end_date is null", [x.person_id]);
            if (!open.some((p) => p.program_id === x.target_program_id)) {
              await tx.query("update program_enrollments set end_date = greatest(start_date, $2::date), status='completed' where person_id=$1 and end_date is null", [x.person_id, dayBefore]);
              await tx.query("insert into program_enrollments (institution_id, person_id, program_id, start_date) values ($1,$2,$3,$4)", [ctx.institution.id, x.person_id, x.target_program_id, eff]);
            }
          }
          if (x.decision === "promote") out.promoted++;
          else out.repeated++;
        } else {
          // Leaving the institution: every other open enrollment ends too, like a status change.
          const leaving = x.decision === "graduate" ? "graduated" : "withdrawn";
          await tx.query(
            "update enrollments set end_date = greatest(start_date - 1, $2::date), status=$3, end_reason=$4 where person_id=$1 and end_date is null",
            [x.person_id, dayBefore, leaving, leaving],
          );
          await tx.query("update program_enrollments set end_date = greatest(start_date, $2::date), status=$3 where person_id=$1 and end_date is null", [
            x.person_id,
            dayBefore,
            x.decision === "graduate" ? "completed" : "withdrawn",
          ]);
          await tx.query(
            `update role_grants set revoked_at=now(), revoked_by=$2 where role='student' and revoked_at is null
               and membership_id in (select id from memberships where person_id=$1)`,
            [x.person_id, ctx.user.id],
          );
          await tx.query("update student_profiles set status=$2, status_changed_at=now() where person_id=$1", [x.person_id, leaving]);
          await audit(tx, ctx.institution.id, `student.status_${leaving}`, "person", x.person_id, { effectiveDate: eff, promotionRunId: d.runId });
          if (x.decision === "graduate") out.graduated++;
          else out.withdrawn++;
        }
        await tx.query("update promotion_decisions set from_enrollment_id=$2, to_enrollment_id=$3 where id=$1", [x.id, c.enrollment_id, toEnrollment]);
      }
      await audit(tx, ctx.institution.id, "promotion.applied", "promotion_run", d.runId, {
        fromSectionId: run.from_section_id,
        effectiveDate: eff,
        promoted: out.promoted,
        repeated: out.repeated,
        graduated: out.graduated,
        withdrawn: out.withdrawn,
        held: out.held,
      });
      return out;
    });
  } catch (e) {
    if (isUniqueViolation(e, "enrollments_open_uq")) throw conflict("progression.error.alreadyEnrolled");
    throw e;
  }
}
