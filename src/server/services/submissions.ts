// Assignments and submissions (phase 2 milestone 2). An assessment with accepts_submissions is an
// assignment (module "assignments", which needs "gradebook").
// - Learners enrolled in the section submit text and up to 3 files (≤ 5 MB each; pdf, png, jpg,
//   docx, txt). File types are checked by their content (magic bytes), not only the extension.
// - Every attempt is kept; resubmitting creates a new attempt. After the due date a submission is
//   accepted only when late work is allowed, and is flagged late.
// - Submission is idempotent per submit key, so a retry after a lost response cannot duplicate.
// - Teachers mark through the gradebook result entry. Guardians see status only, never content.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { readStored, withFiles } from "../files";
import { assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { sectionAccess } from "./gradebook";
import { rosterOn } from "./students";
import { rateLimit } from "../auth/rate-limit";
import { audit } from "./audit";

export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 5_000_000; // matches the submission_files size check
export const MAX_BODY_CHARS = 20_000;

type FileKind = "pdf" | "png" | "jpg" | "docx" | "txt";
const EXT: Record<string, FileKind> = { pdf: "pdf", png: "png", jpg: "jpg", jpeg: "jpg", docx: "docx", txt: "txt" };
const CONTENT_TYPE: Record<FileKind, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain; charset=utf-8",
};
export const ACCEPT_ATTR = ".pdf,.png,.jpg,.jpeg,.docx,.txt";

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

/** The file kind if the content matches the extension, else null. */
export function detectFileKind(filename: string, data: Uint8Array): FileKind | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const kind = EXT[ext];
  if (!kind) return null;
  switch (kind) {
    case "pdf":
      return startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? kind : null; // %PDF-
    case "png":
      return startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? kind : null;
    case "jpg":
      return startsWith(data, [0xff, 0xd8, 0xff]) ? kind : null;
    case "docx":
      return startsWith(data, [0x50, 0x4b, 0x03, 0x04]) ? kind : null; // ZIP container
    case "txt": {
      if (data.includes(0)) return null;
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(data);
        return kind;
      } catch {
        return null;
      }
    }
  }
}

/** A safe display filename: no path, no control characters, bounded length. */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  // eslint-disable-next-line no-control-regex
  const clean = base.normalize("NFC").replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "_").trim();
  return (clean || "file").slice(-150);
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const uuidOk = (s: unknown): s is string => z.string().uuid().safeParse(s).success;

// ───────────── Loading and access ─────────────

interface AssignmentRow {
  id: string;
  section_id: string;
  section_name: string;
  course_name: string | null;
  campus_id: string;
  title: string;
  kind: string;
  instructions: string | null;
  max_score: string;
  due_at: Date | null;
  allow_late: boolean;
  results_status: string;
  archived_at: Date | null;
}

async function loadAssignment(tx: Queryable, id: string): Promise<AssignmentRow | null> {
  if (!uuidOk(id)) return null;
  return one<AssignmentRow>(
    tx,
    `select a.id, a.section_id, s.name as section_name, co.name as course_name, s.campus_id, a.title, a.kind, a.instructions, a.max_score,
            a.due_at, a.allow_late, a.results_status, a.archived_at
       from assessments a join sections s on s.id=a.section_id left join courses co on co.id=s.course_id
      where a.id=$1 and a.accepts_submissions`,
    [id],
  );
}

async function enrolledNow(tx: Queryable, personId: string, sectionId: string, today: string): Promise<boolean> {
  return !!(await one(
    tx,
    "select 1 from enrollments where person_id=$1 and section_id=$2 and start_date <= $3 and (end_date is null or end_date >= $3)",
    [personId, sectionId, today],
  ));
}

export type SubmissionStatus = "submitted" | "late" | "missing" | "open";

function statusOf(latest: { is_late: boolean } | null | undefined, dueAt: Date | null, now: Date): SubmissionStatus {
  if (latest) return latest.is_late ? "late" : "submitted";
  if (dueAt && now > new Date(dueAt)) return "missing";
  return "open";
}

// ───────────── Learner side ─────────────

export interface MyAssignmentRow {
  id: string;
  title: string;
  section_name: string;
  course_name: string | null;
  due_at: Date | null;
  allow_late: boolean;
  status: SubmissionStatus;
  attempts: number;
  last_submitted_at: Date | null;
  /** Only when the assessment's results are published. */
  result: { score: number | null; mark: string; max_score: number } | null;
}

/** Assignments in the learner's current sections, with their own status. */
export async function myAssignments(ctx: WorkspaceCtx): Promise<MyAssignmentRow[]> {
  assertModule(ctx, "assignments");
  if (!ctx.isStudent) throw forbidden();
  return ctxTx(ctx, (tx) => assignmentsForLearner(tx, ctx.personId, ctx.today, true));
}

async function assignmentsForLearner(tx: Queryable, personId: string, today: string, withResults: boolean): Promise<MyAssignmentRow[]> {
  const rows = await many<{
    id: string;
    title: string;
    section_name: string;
    course_name: string | null;
    due_at: Date | null;
    allow_late: boolean;
    results_status: string;
    max_score: string;
    attempts: number;
    last_late: boolean | null;
    last_submitted_at: Date | null;
    score: string | null;
    mark: string | null;
  }>(
    tx,
    `select a.id, a.title, s.name as section_name, co.name as course_name, a.due_at, a.allow_late, a.results_status, a.max_score,
            (select count(*)::int from submissions x where x.assessment_id=a.id and x.person_id=$1) as attempts,
            (select x.is_late from submissions x where x.assessment_id=a.id and x.person_id=$1 order by x.attempt desc limit 1) as last_late,
            (select x.submitted_at from submissions x where x.assessment_id=a.id and x.person_id=$1 order by x.attempt desc limit 1) as last_submitted_at,
            r.score, r.mark
       from assessments a join sections s on s.id=a.section_id left join courses co on co.id=s.course_id
       left join assessment_results r on r.assessment_id=a.id and r.person_id=$1 and a.results_status='published'
      where a.accepts_submissions and a.archived_at is null
        and exists (select 1 from enrollments e where e.person_id=$1 and e.section_id=a.section_id and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2))
      order by a.due_at nulls last, a.created_at`,
    [personId, today],
  );
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    section_name: r.section_name,
    course_name: r.course_name,
    due_at: r.due_at,
    allow_late: r.allow_late,
    status: statusOf(r.attempts ? { is_late: !!r.last_late } : null, r.due_at, now),
    attempts: r.attempts,
    last_submitted_at: r.last_submitted_at,
    result: withResults && r.results_status === "published" && r.mark ? { score: r.score === null ? null : Number(r.score), mark: r.mark, max_score: Number(r.max_score) } : null,
  }));
}

export interface AttemptView {
  id: string;
  attempt: number;
  body: string | null;
  submitted_at: Date;
  is_late: boolean;
  submitted_by_name: string | null;
  files: { id: string; filename: string; content_type: string; size_bytes: number }[];
}

async function attemptsOf(tx: Queryable, assessmentId: string, personId: string): Promise<AttemptView[]> {
  return many<AttemptView>(
    tx,
    `select x.id, x.attempt, x.body, x.submitted_at, x.is_late, u.display_name as submitted_by_name,
            coalesce((select json_agg(json_build_object('id', f.id, 'filename', f.filename, 'content_type', f.content_type, 'size_bytes', f.size_bytes) order by f.created_at)
                        from submission_files f where f.submission_id=x.id), '[]') as files
       from submissions x left join users u on u.id=x.submitted_by
      where x.assessment_id=$1 and x.person_id=$2 order by x.attempt desc`,
    [assessmentId, personId],
  );
}

export interface MyAssignmentView {
  assignment: { id: string; title: string; kind: string; instructions: string | null; section_name: string; course_name: string | null; due_at: Date | null; allow_late: boolean; max_score: number };
  attempts: AttemptView[];
  status: SubmissionStatus;
  canSubmit: boolean;
  /** Why submitting is closed, as a message key (null when open). */
  closedReason: string | null;
  willBeLate: boolean;
  result: { score: number | null; mark: string; comment: string | null } | null;
}

function closedReason(a: AssignmentRow, now: Date): string | null {
  if (a.archived_at) return "assignments.error.archived";
  if (a.results_status === "approved" || a.results_status === "published") return "assignments.error.graded";
  if (a.due_at && now > new Date(a.due_at) && !a.allow_late) return "assignments.error.closed";
  return null;
}

/** One assignment for the signed-in learner (enrolled in its section), with attempt history. */
export async function getMyAssignment(ctx: WorkspaceCtx, assessmentId: string): Promise<MyAssignmentView> {
  assertModule(ctx, "assignments");
  if (!ctx.isStudent) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const a = await loadAssignment(tx, assessmentId);
    if (!a || a.archived_at || !(await enrolledNow(tx, ctx.personId, a.section_id, ctx.today))) throw notFound();
    const attempts = await attemptsOf(tx, a.id, ctx.personId);
    const now = new Date();
    const reason = closedReason(a, now);
    const r =
      a.results_status === "published"
        ? await one<{ score: string | null; mark: string; comment: string | null }>(tx, "select score, mark, comment from assessment_results where assessment_id=$1 and person_id=$2", [
            a.id,
            ctx.personId,
          ])
        : null;
    return {
      assignment: {
        id: a.id,
        title: a.title,
        kind: a.kind,
        instructions: a.instructions,
        section_name: a.section_name,
        course_name: a.course_name,
        due_at: a.due_at,
        allow_late: a.allow_late,
        max_score: Number(a.max_score),
      },
      attempts,
      status: statusOf(attempts[0], a.due_at, now),
      canSubmit: reason === null,
      closedReason: reason,
      willBeLate: !!a.due_at && now > new Date(a.due_at),
      result: r ? { score: r.score === null ? null : Number(r.score), mark: r.mark, comment: r.comment } : null,
    };
  });
}

export interface UploadFile {
  name: string;
  data: Uint8Array;
}

const submitSchema = z.object({
  assessmentId: z.string().uuid(),
  body: z
    .string()
    .max(MAX_BODY_CHARS, "assignments.error.bodyTooLong")
    .optional()
    .transform((v) => (v && v.trim() ? v.normalize("NFC") : null)),
  submitKey: z.string().min(8).max(100),
});

/**
 * Submit an attempt. Idempotent per submitKey (a retry returns the stored attempt). Needs text or
 * at least one file. After the due date only when late work is allowed (flagged late).
 */
export async function submitAssignment(
  ctx: WorkspaceCtx,
  input: { assessmentId: string; body?: string | null; submitKey: string; files?: UploadFile[] },
  now: Date = new Date(),
): Promise<{ id: string; attempt: number; isLate: boolean; replay: boolean }> {
  assertModule(ctx, "assignments");
  if (!ctx.isStudent) throw forbidden();
  const d = parse(submitSchema, { assessmentId: input.assessmentId, body: input.body ?? undefined, submitKey: input.submitKey });
  const files = (input.files ?? []).filter((f) => f.data.length > 0);
  if (files.length > MAX_FILES) throw invalid({ files: "assignments.error.tooManyFiles" }, "assignments.error.tooManyFiles");
  const checked = files.map((f) => {
    const filename = safeFilename(f.name);
    if (f.data.length > MAX_FILE_BYTES) throw new AppError("validation", "assignments.error.fileTooLarge", { files: "assignments.error.fileTooLarge" }, { file: filename });
    const kind = detectFileKind(filename, f.data);
    if (!kind) throw new AppError("validation", "assignments.error.fileType", { files: "assignments.error.fileType" }, { file: filename });
    return { filename, kind, data: f.data };
  });
  if (!d.body && !checked.length) throw invalid({ body: "assignments.error.empty" }, "assignments.error.empty");

  // Every attempt is stored, so bound how fast one account can add files.
  await rateLimit(`assignment-submit:${ctx.user.id}`, 30, 3600);

  return withFiles(ctx.institution.id, checked.map((f) => f.data), (stored) => ctxTx(ctx, async (tx) => {
    const prior = await one<{ id: string; assessment_id: string; person_id: string; attempt: number; is_late: boolean }>(
      tx,
      "select id, assessment_id, person_id, attempt, is_late from submissions where submit_key=$1",
      [d.submitKey],
    );
    if (prior) {
      if (prior.assessment_id !== d.assessmentId || prior.person_id !== ctx.personId) throw conflict("assignments.error.keyReused");
      return { id: prior.id, attempt: prior.attempt, isLate: prior.is_late, replay: true };
    }
    // Serialise attempts for this assignment.
    await tx.query("select id from assessments where id=$1 for update", [d.assessmentId]);
    const a = await loadAssignment(tx, d.assessmentId);
    if (!a || a.archived_at || !(await enrolledNow(tx, ctx.personId, a.section_id, ctx.today))) throw notFound();
    const reason = closedReason(a, now);
    if (reason) throw conflict(reason);
    const isLate = !!a.due_at && now > new Date(a.due_at);
    const next = await one<{ n: number }>(tx, "select coalesce(max(attempt), 0)::int + 1 as n from submissions where assessment_id=$1 and person_id=$2", [a.id, ctx.personId]);
    const s = (await one<{ id: string }>(
      tx,
      `insert into submissions (institution_id, assessment_id, person_id, attempt, body, submitted_by, submitted_at, is_late, submit_key)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [ctx.institution.id, a.id, ctx.personId, next!.n, d.body, ctx.user.id, now, isLate, d.submitKey],
    ))!;
    for (const [i, f] of checked.entries())
      await tx.query("insert into submission_files (institution_id, submission_id, filename, content_type, size_bytes, data, file_key) values ($1,$2,$3,$4,$5,$6,$7)", [
        ctx.institution.id,
        s.id,
        f.filename,
        CONTENT_TYPE[f.kind],
        f.data.length,
        stored[i].data,
        stored[i].key,
      ]);
    await audit(tx, ctx.institution.id, "assignments.submitted", "assessment", a.id, { submissionId: s.id, attempt: next!.n, late: isLate, files: checked.length });
    return { id: s.id, attempt: next!.n, isLate, replay: false };
  }));
}

// ───────────── Staff side ─────────────

export interface TeacherAssignmentRow {
  id: string;
  title: string;
  section_id: string;
  section_name: string;
  course_name: string | null;
  due_at: Date | null;
  results_status: string;
  enrolled: number;
  submitted: number;
  late: number;
}

/** Assignments in the caller's gradebook sections (own classes; staff: sections in scope). */
export async function teacherAssignments(ctx: WorkspaceCtx): Promise<TeacherAssignmentRow[]> {
  assertModule(ctx, "assignments");
  const own = can(ctx, "grades.enter") ? ctx.teachingSectionIds : [];
  const perms = (["grades.view", "grades.review", "academics.manage"] as const).filter((p) => can(ctx, p));
  if (!own.length && !perms.length && !can(ctx, "grades.enter")) throw forbidden();
  let all = false;
  const campuses = new Set<string>();
  for (const p of perms) {
    const s = campusScope(ctx, p);
    if (s === null) all = true;
    else s.forEach((c) => campuses.add(c));
  }
  return ctxTx(ctx, (tx) =>
    many<TeacherAssignmentRow>(
      tx,
      `select a.id, a.title, a.section_id, s.name as section_name, co.name as course_name, a.due_at, a.results_status,
              (select count(*)::int from enrollments e where e.section_id=s.id and e.start_date <= $4 and (e.end_date is null or e.end_date >= $4)) as enrolled,
              (select count(distinct x.person_id)::int from submissions x where x.assessment_id=a.id) as submitted,
              (select count(*)::int from (select distinct on (x.person_id) x.is_late from submissions x where x.assessment_id=a.id order by x.person_id, x.attempt desc) l where l.is_late) as late
         from assessments a join sections s on s.id=a.section_id left join courses co on co.id=s.course_id
        where a.accepts_submissions and a.archived_at is null and s.archived_at is null
          and (s.id = any($1::uuid[]) or $2 or s.campus_id = any($3::uuid[]))
        order by a.due_at nulls last, a.created_at`,
      [own, all, [...campuses], ctx.today],
    ),
  );
}

export interface SubmissionsView {
  assignment: { id: string; title: string; section_id: string; section_name: string; course_name: string | null; due_at: Date | null; allow_late: boolean; results_status: string; instructions: string | null };
  canMark: boolean;
  learners: {
    person_id: string;
    display_name: string;
    student_number: string;
    onRoster: boolean;
    status: SubmissionStatus;
    attempts: AttemptView[];
    result: { score: number | null; mark: string } | null;
  }[];
}

/** Submissions per learner (latest attempt first, full history) for staff who may see the section. */
export async function assignmentSubmissions(ctx: WorkspaceCtx, assessmentId: string): Promise<SubmissionsView> {
  assertModule(ctx, "assignments");
  return ctxTx(ctx, async (tx) => {
    const a = await loadAssignment(tx, assessmentId);
    if (!a) throw notFound();
    const acc = sectionAccess(ctx, { id: a.section_id, campus_id: a.campus_id });
    if (!acc.view) throw notFound();
    const roster = await rosterOn(tx, a.section_id, ctx.today);
    const subs = await many<AttemptView & { person_id: string; display_name: string; student_number: string }>(
      tx,
      `select x.id, x.person_id, p.display_name, sp.student_number, x.attempt, x.body, x.submitted_at, x.is_late, u.display_name as submitted_by_name,
              coalesce((select json_agg(json_build_object('id', f.id, 'filename', f.filename, 'content_type', f.content_type, 'size_bytes', f.size_bytes) order by f.created_at)
                          from submission_files f where f.submission_id=x.id), '[]') as files
         from submissions x join people p on p.id=x.person_id join student_profiles sp on sp.person_id=x.person_id left join users u on u.id=x.submitted_by
        where x.assessment_id=$1 order by x.attempt desc`,
      [a.id],
    );
    const results = await many<{ person_id: string; score: string | null; mark: string }>(tx, "select person_id, score, mark from assessment_results where assessment_id=$1", [a.id]);
    const resBy = new Map(results.map((r) => [r.person_id, r]));
    const people = new Map<string, { person_id: string; display_name: string; student_number: string; onRoster: boolean }>();
    for (const r of roster) people.set(r.person_id, { person_id: r.person_id, display_name: r.display_name, student_number: r.student_number, onRoster: true });
    for (const s of subs) if (!people.has(s.person_id)) people.set(s.person_id, { person_id: s.person_id, display_name: s.display_name, student_number: s.student_number, onRoster: false });
    const now = new Date();
    return {
      assignment: {
        id: a.id,
        title: a.title,
        section_id: a.section_id,
        section_name: a.section_name,
        course_name: a.course_name,
        due_at: a.due_at,
        allow_late: a.allow_late,
        results_status: a.results_status,
        instructions: a.instructions,
      },
      canMark: acc.enter,
      learners: [...people.values()].map((p) => {
        const attempts = subs
          .filter((s) => s.person_id === p.person_id)
          .map(({ person_id: _p, display_name: _d, student_number: _n, ...rest }) => {
            void _p;
            void _d;
            void _n;
            return rest;
          });
        const r = resBy.get(p.person_id);
        return { ...p, status: statusOf(attempts[0], a.due_at, now), attempts, result: r ? { score: r.score === null ? null : Number(r.score), mark: r.mark } : null };
      }),
    };
  });
}

/**
 * A submitted file, re-checking access on every request: the learner who owns it, a teacher (or
 * academics manager) of the section, or grades.view within campus scope. Anyone else: not found.
 */
export async function submissionFile(ctx: WorkspaceCtx, fileId: string): Promise<{ filename: string; contentType: string; data: Uint8Array }> {
  assertModule(ctx, "assignments");
  if (!uuidOk(fileId)) throw notFound();
  const f = await ctxTx(ctx, async (tx) => {
    const f = await one<{ filename: string; content_type: string; data: Uint8Array | null; file_key: string | null; person_id: string; section_id: string; campus_id: string }>(
      tx,
      `select f.filename, f.content_type, f.data, f.file_key, x.person_id, a.section_id, s.campus_id
         from submission_files f join submissions x on x.id=f.submission_id join assessments a on a.id=x.assessment_id join sections s on s.id=a.section_id
        where f.id=$1`,
      [fileId],
    );
    if (!f) throw notFound();
    const owner = ctx.isStudent && f.person_id === ctx.personId;
    const teacher = sectionAccess(ctx, { id: f.section_id, campus_id: f.campus_id }).enter;
    const viewer = can(ctx, "grades.view") && inCampusScope(ctx, "grades.view", f.campus_id);
    if (!owner && !teacher && !viewer) throw notFound();
    return f;
  });
  return { filename: f.filename, contentType: f.content_type, data: await readStored(f) };
}

/** Guardian view: assignment status of a learner (submitted, late, missing, open), never content. */
export async function learnerAssignmentStatus(ctx: WorkspaceCtx, personId: string): Promise<{ id: string; title: string; section_name: string; course_name: string | null; due_at: Date | null; status: SubmissionStatus }[]> {
  assertModule(ctx, "assignments");
  if (!uuidOk(personId)) throw notFound();
  const ok = ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewResults);
  if (!ok) throw notFound();
  return ctxTx(ctx, async (tx) =>
    (await assignmentsForLearner(tx, personId, ctx.today, false)).map((r) => ({ id: r.id, title: r.title, section_name: r.section_name, course_name: r.course_name, due_at: r.due_at, status: r.status })),
  );
}
