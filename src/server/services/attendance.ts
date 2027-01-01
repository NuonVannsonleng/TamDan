// Attendance registers (spec 5E). One register per session, one entry per learner.
// - The eligible roster comes from dated enrollments on the session date.
// - Everyone starts unmarked; drafts never count; unsubmitted classes are never "absent".
// - Optimistic concurrency (version) surfaces competing edits instead of silently overwriting.
// - Submission is idempotent per submitKey, so a retry after a lost response cannot duplicate.
// - Corrections keep the original mark and record reason, editor and time.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { ensureSessions } from "./academics";
import { rosterOn } from "./students";
import { audit } from "./audit";
import { noticeAbsent, noticeCorrected } from "./auto-notices";
import { coverAccess, coverAccessSql, coversOf, type SessionCover } from "./cover";

export const MARKS = ["present", "late", "absent", "excused"] as const;
export type Mark = (typeof MARKS)[number];

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Rate ─────────────

export interface RateSummary {
  present: number;
  late: number;
  absent: number;
  excused: number;
  unmarked: number;
  attended: number; // present + late
  eligible: number; // present + late + absent
  rate: number | null; // null when eligible = 0
  submittedRegisters: number;
}

/**
 * First-release formula: Late counts as attended. Excused, cancelled sessions and unmarked records
 * are excluded from the denominator. rate = (present + late) / (present + late + absent).
 */
export function computeRate(marks: (Mark | null)[], submittedRegisters = 1): RateSummary {
  const c = { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 };
  for (const m of marks) {
    if (m === null) c.unmarked++;
    else c[m]++;
  }
  const attended = c.present + c.late;
  const eligible = attended + c.absent;
  return { ...c, attended, eligible, rate: eligible ? attended / eligible : null, submittedRegisters };
}

export function formatRate(r: RateSummary): string {
  return r.rate === null ? "—" : `${(Math.round(r.rate * 1000) / 10).toFixed(1).replace(/\.0$/, "")}%`;
}

// ───────────── Access ─────────────

interface SessionInfo {
  id: string;
  section_id: string;
  section_name: string;
  section_kind: string;
  course_name: string | null;
  campus_id: string;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  status: "scheduled" | "cancelled";
  room_name: string | null;
  teachers: { person_id: string; name: string }[];
}

async function loadSession(tx: Queryable, sessionId: string): Promise<SessionInfo | null> {
  return one<SessionInfo>(
    tx,
    `select cs.id, cs.section_id, s.name as section_name, s.kind as section_kind, co.name as course_name, s.campus_id, c.name as campus_name,
            cs.date, cs.start_time, cs.end_time, cs.status, r.name as room_name,
            coalesce((select json_agg(json_build_object('person_id', ta.person_id, 'name', p.display_name) order by ta.role, p.display_name)
                        from teaching_assignments ta join people p on p.id=ta.person_id
                       where ta.section_id=s.id and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date)), '[]') as teachers
       from class_sessions cs join sections s on s.id=cs.section_id join campuses c on c.id=s.campus_id
       left join courses co on co.id=s.course_id left join rooms r on r.id=cs.room_id where cs.id=$1`,
    [sessionId],
  );
}

/** Teacher of this section on that date, with an active employment. */
async function teachesOn(tx: Queryable, ctx: WorkspaceCtx, sectionId: string, date: string): Promise<boolean> {
  if (!can(ctx, "attendance.take")) return false;
  return !!(await one(
    tx,
    `select 1 from teaching_assignments ta join employee_profiles ep on ep.person_id=ta.person_id
      where ta.section_id=$1 and ta.person_id=$2 and ta.start_date <= $3 and (ta.end_date is null or ta.end_date >= $3)
        and ta.start_date <= $4 and (ta.end_date is null or ta.end_date >= $4) and ep.status='active'`,
    [sectionId, ctx.personId, date, ctx.today],
  ));
}

async function accessFor(tx: Queryable, ctx: WorkspaceCtx, s: SessionInfo): Promise<{ take: boolean; view: boolean; correct: boolean }> {
  const teaches = await teachesOn(tx, ctx, s.section_id, s.date);
  // A substitute takes and submits this one register for a few days. Corrections stay with the teacher.
  const take = teaches || (await coverAccess(tx, ctx, s.id));
  const viewAll = can(ctx, "attendance.view") && inCampusScope(ctx, "attendance.view", s.campus_id);
  const correct = (can(ctx, "attendance.correct") && inCampusScope(ctx, "attendance.correct", s.campus_id)) || teaches;
  return { take, view: take || viewAll, correct };
}

// ───────────── Today ─────────────

export interface TodaySession {
  id: string;
  section_id: string;
  section_name: string;
  section_kind: string;
  course_name: string | null;
  campus_id: string;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  room_name: string | null;
  status: "scheduled" | "cancelled";
  register_status: "draft" | "submitted" | null;
  teachers: string[];
  roster_size: number;
  can_take: boolean;
  /** Absent teacher(s) the caller covers here. */
  cover_for: string[];
  /** Substitutes assigned to this session. */
  covered_by: string[];
}

/**
 * Sessions on a date. Teachers see the sections they teach and the sessions they cover; staff with
 * attendance.view see their campus scope (mine=false). Register state included so dashboards can show what is still pending.
 */
export async function sessionsOn(ctx: WorkspaceCtx, date: string, opts: { mine?: boolean; campusId?: string } = {}): Promise<TodaySession[]> {
  assertModule(ctx, "attendance");
  const viewAll = can(ctx, "attendance.view") && !opts.mine;
  if (!viewAll && !can(ctx, "attendance.take")) throw forbidden();
  const scope = viewAll ? campusScope(ctx, "attendance.view") : null;
  return ctxTx(ctx, async (tx) => {
    await ensureSessions(tx, ctx.institution.id, date, date);
    const rows = await many<TodaySession & { teacher_ids: string[] }>(
      tx,
      `select cs.id, cs.section_id, s.name as section_name, s.kind as section_kind, co.name as course_name, s.campus_id, c.name as campus_name,
              cs.date, cs.start_time, cs.end_time, r.name as room_name, cs.status, ar.status as register_status,
              coalesce((select array_agg(p.display_name order by p.display_name) from teaching_assignments ta join people p on p.id=ta.person_id
                         where ta.section_id=s.id and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date)), '{}') as teachers,
              coalesce((select array_agg(ta.person_id) from teaching_assignments ta join employee_profiles ep on ep.person_id=ta.person_id
                         where ta.section_id=s.id and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date) and ep.status='active'), '{}') as teacher_ids,
              (select count(*)::int from enrollments e where e.section_id=s.id and e.start_date <= cs.date and (e.end_date is null or e.end_date >= cs.date)) as roster_size
         from class_sessions cs join sections s on s.id=cs.section_id and s.archived_at is null join campuses c on c.id=s.campus_id
         left join courses co on co.id=s.course_id left join rooms r on r.id=cs.room_id
         left join attendance_registers ar on ar.session_id=cs.id
        where cs.date=$1 and ($2::uuid[] is null or s.campus_id = any($2)) and ($3::uuid is null or s.campus_id=$3)
        order by cs.start_time, s.name`,
      [date, scope, opts.campusId ?? null],
    );
    const canTakeAny = can(ctx, "attendance.take") && date <= ctx.today;
    const covers = await coversOf(tx, ctx, rows.map((r) => r.id));
    const coverIds = new Set((await many<{ id: string }>(tx, `select cs.id from class_sessions cs where cs.date=$1 and $2::uuid is not null and $3::date is not null and ${coverAccessSql(ctx, "cs", "$2", "$3::date")}`, [date, ctx.personId, ctx.today])).map((r) => r.id));
    return rows
      .map(({ teacher_ids, ...r }) => {
        const c = covers.get(r.id) ?? [];
        return {
          ...r,
          can_take: canTakeAny && (teacher_ids.includes(ctx.personId) || coverIds.has(r.id)) && r.status === "scheduled",
          cover_for: c.filter((x) => x.cover_person_id === ctx.personId).map((x) => x.absent_name),
          covered_by: c.map((x) => x.cover_name),
        };
      })
      .filter((r) => viewAll || r.can_take || (r.status === "cancelled" && (ctx.teachingSectionIds.includes(r.section_id) || coverIds.has(r.id))));
  });
}

// ───────────── Register ─────────────

export interface RegisterEntry {
  person_id: string;
  display_name: string;
  local_name: string | null;
  student_number: string;
  entry_id: string | null;
  status: Mark | null;
  original_status: Mark | null;
  note: string | null;
  corrected: boolean;
}

export interface RegisterView {
  session: SessionInfo;
  register: { id: string; status: "draft" | "submitted"; version: number; submitted_at: Date | null; submitted_by_name: string | null; updated_at: Date; submit_key: string | null } | null;
  entries: RegisterEntry[];
  summary: RateSummary;
  access: { take: boolean; correct: boolean };
  /** Active substitutes for this session. */
  covers: SessionCover[];
  corrections: { id: string; person_name: string; old_status: Mark; new_status: Mark; reason: string; editor: string; created_at: Date }[];
}

async function buildView(tx: Queryable, ctx: WorkspaceCtx, sessionId: string): Promise<RegisterView> {
  const s = await loadSession(tx, sessionId);
  if (!s) throw notFound();
  const acc = await accessFor(tx, ctx, s);
  if (!acc.view) throw notFound();
  const reg = await one<RegisterView["register"]>(
    tx,
    `select ar.id, ar.status, ar.version, ar.submitted_at, u.display_name as submitted_by_name, ar.updated_at, ar.submit_key
       from attendance_registers ar left join users u on u.id=ar.submitted_by where ar.session_id=$1`,
    [sessionId],
  );
  let entries: RegisterEntry[];
  if (reg?.status === "submitted") {
    // Submitted: the dated snapshot stored with the register.
    entries = await many<RegisterEntry>(
      tx,
      `select ae.person_id, p.display_name, p.local_name, sp.student_number, ae.id as entry_id, ae.status, ae.original_status, ae.note,
              exists (select 1 from attendance_corrections c where c.entry_id=ae.id) as corrected
         from attendance_entries ae join people p on p.id=ae.person_id join student_profiles sp on sp.person_id=ae.person_id
        where ae.register_id=$1 order by p.display_name`,
      [reg.id],
    );
  } else {
    // Not yet submitted: the eligible roster as of the session date, merged with any draft marks.
    const roster = await rosterOn(tx, s.section_id, s.date);
    const draft = reg
      ? await many<{ person_id: string; id: string; status: Mark | null; note: string | null }>(tx, "select person_id, id, status, note from attendance_entries where register_id=$1", [reg.id])
      : [];
    const byPerson = new Map(draft.map((d) => [d.person_id, d]));
    entries = roster.map((r) => {
      const d = byPerson.get(r.person_id);
      return { ...r, entry_id: d?.id ?? null, status: d?.status ?? null, original_status: null, note: d?.note ?? null, corrected: false };
    });
  }
  // Restricted notes are visible only to people who can take or correct this register.
  if (!acc.take && !acc.correct) for (const e of entries) e.note = null;
  const corrections =
    reg?.status === "submitted"
      ? await many<RegisterView["corrections"][number]>(
          tx,
          `select c.id, p.display_name as person_name, c.old_status, c.new_status, c.reason, u.display_name as editor, c.created_at
             from attendance_corrections c join attendance_entries ae on ae.id=c.entry_id join people p on p.id=ae.person_id join users u on u.id=c.corrected_by
            where ae.register_id=$1 order by c.created_at`,
          [reg.id],
        )
      : [];
  const summary = reg?.status === "submitted" ? computeRate(entries.map((e) => e.status)) : { ...computeRate(entries.map((e) => e.status)), submittedRegisters: 0 };
  if (reg && !acc.take && !acc.correct) reg.submit_key = null;
  return { session: s, register: reg, entries, summary, access: { take: acc.take && s.status === "scheduled", correct: acc.correct }, covers: (await coversOf(tx, ctx, [s.id])).get(s.id) ?? [], corrections };
}

export async function getRegister(ctx: WorkspaceCtx, sessionId: string): Promise<RegisterView> {
  assertModule(ctx, "attendance");
  return ctxTx(ctx, (tx) => buildView(tx, ctx, sessionId));
}

const markSchema = z.object({
  personId: z.string().uuid(),
  status: z.enum(MARKS).nullable(),
  note: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => v || null),
});
const saveSchema = z.object({
  sessionId: z.string().uuid(),
  baseVersion: z.number().int().min(0), // 0 = no register existed when the editor loaded
  marks: z.array(markSchema).max(2000),
});
const submitSchema = saveSchema.extend({ submitKey: z.string().min(8).max(100) });

async function lockOrCreate(tx: Queryable, ctx: WorkspaceCtx, sessionId: string) {
  await tx.query(
    "insert into attendance_registers (institution_id, session_id, version, updated_by) values ($1,$2,0,$3) on conflict (institution_id, session_id) do nothing",
    [ctx.institution.id, sessionId, ctx.user.id],
  );
  return (await one<{ id: string; status: string; version: number; submit_key: string | null }>(
    tx,
    "select id, status, version, submit_key from attendance_registers where session_id=$1 for update",
    [sessionId],
  ))!;
}

function conflictWith(view: RegisterView, key: string) {
  return new AppError("conflict", key, undefined, { server: { version: view.register?.version ?? 0, status: view.register?.status, entries: view.entries.map((e) => ({ personId: e.person_id, status: e.status, note: e.note })) } });
}

async function writeMarks(tx: Queryable, ctx: WorkspaceCtx, registerId: string, eligible: Set<string>, marks: z.output<typeof markSchema>[]) {
  for (const m of marks) {
    if (!eligible.has(m.personId)) throw invalid({ marks: "attendance.error.notOnRoster" });
    await tx.query(
      `insert into attendance_entries (institution_id, register_id, person_id, status, note) values ($1,$2,$3,$4,$5)
       on conflict (institution_id, register_id, person_id) do update set status=excluded.status, note=excluded.note, updated_at=now()`,
      [ctx.institution.id, registerId, m.personId, m.status, m.note ?? null],
    );
  }
  // Drop draft rows for learners no longer eligible (e.g. enrollment ended before the session date).
  await tx.query("delete from attendance_entries where register_id=$1 and not (person_id = any($2::uuid[]))", [registerId, [...eligible]]);
}

/** Save a draft. Fails with a conflict (carrying the server's marks) if someone else saved meanwhile. */
export async function saveDraft(ctx: WorkspaceCtx, input: unknown): Promise<{ version: number; savedAt: Date }> {
  assertModule(ctx, "attendance");
  const d = parse(saveSchema, input);
  return ctxTx(ctx, async (tx) => {
    const s = await loadSession(tx, d.sessionId);
    if (!s) throw notFound();
    if (!(await teachesOn(tx, ctx, s.section_id, s.date)) && !(await coverAccess(tx, ctx, s.id))) throw forbidden("attendance.error.notYourClass");
    if (s.status === "cancelled") throw conflict("attendance.error.cancelled");
    if (s.date > ctx.today) throw conflict("attendance.error.future");
    const reg = await lockOrCreate(tx, ctx, d.sessionId);
    if (reg.status === "submitted") throw conflictWith(await buildView(tx, ctx, d.sessionId), "attendance.error.alreadySubmitted");
    if (reg.version !== d.baseVersion) throw conflictWith(await buildView(tx, ctx, d.sessionId), "attendance.error.concurrentEdit");
    const roster = await rosterOn(tx, s.section_id, s.date);
    await writeMarks(tx, ctx, reg.id, new Set(roster.map((r) => r.person_id)), d.marks);
    const r = await one<{ version: number; updated_at: Date }>(
      tx,
      "update attendance_registers set version=version+1, updated_at=now(), updated_by=$2 where id=$1 returning version, updated_at",
      [reg.id, ctx.user.id],
    );
    return { version: r!.version, savedAt: r!.updated_at };
  });
}

/**
 * Submit once. Every eligible learner needs a mark. A retry with the same submitKey after a lost
 * response returns success without creating anything new; a different submission is a conflict.
 */
export async function submitRegister(ctx: WorkspaceCtx, input: unknown): Promise<{ version: number; submittedAt: Date; replay: boolean }> {
  assertModule(ctx, "attendance");
  const d = parse(submitSchema, input);
  return ctxTx(ctx, async (tx) => {
    const s = await loadSession(tx, d.sessionId);
    if (!s) throw notFound();
    if (!(await teachesOn(tx, ctx, s.section_id, s.date)) && !(await coverAccess(tx, ctx, s.id))) throw forbidden("attendance.error.notYourClass");
    if (s.status === "cancelled") throw conflict("attendance.error.cancelled");
    if (s.date > ctx.today) throw conflict("attendance.error.future");
    const reg = await lockOrCreate(tx, ctx, d.sessionId);
    if (reg.status === "submitted") {
      if (reg.submit_key === d.submitKey) {
        const r = await one<{ version: number; submitted_at: Date }>(tx, "select version, submitted_at from attendance_registers where id=$1", [reg.id]);
        return { version: r!.version, submittedAt: r!.submitted_at, replay: true };
      }
      throw conflictWith(await buildView(tx, ctx, d.sessionId), "attendance.error.alreadySubmitted");
    }
    if (reg.version !== d.baseVersion) throw conflictWith(await buildView(tx, ctx, d.sessionId), "attendance.error.concurrentEdit");
    const roster = await rosterOn(tx, s.section_id, s.date);
    const eligible = new Set(roster.map((r) => r.person_id));
    const marked = new Map(d.marks.map((m) => [m.personId, m]));
    const missing = roster.filter((r) => !marked.get(r.person_id)?.status);
    if (missing.length) throw new AppError("validation", "attendance.error.unmarked", { marks: "attendance.error.unmarked" }, { missing: missing.map((m) => m.person_id) });
    await writeMarks(tx, ctx, reg.id, eligible, d.marks);
    await tx.query("update attendance_entries set original_status=status where register_id=$1", [reg.id]);
    const r = await one<{ version: number; submitted_at: Date }>(
      tx,
      `update attendance_registers set status='submitted', submitted_at=now(), submitted_by=$2, submit_key=$3, version=version+1, updated_at=now(), updated_by=$2
        where id=$1 returning version, submitted_at`,
      [reg.id, ctx.user.id, d.submitKey],
    );
    const sum = computeRate(d.marks.map((m) => m.status));
    await audit(tx, ctx.institution.id, "attendance.submitted", "class_session", d.sessionId, {
      present: sum.present,
      late: sum.late,
      absent: sum.absent,
      excused: sum.excused,
    });
    await noticeAbsent(tx, ctx, d.marks.filter((m) => m.status === "absent" && eligible.has(m.personId)).map((m) => m.personId), s.date);
    return { version: r!.version, submittedAt: r!.submitted_at, replay: false };
  });
}

/** After a lost response: did the server save the register? */
export async function registerState(ctx: WorkspaceCtx, sessionId: string) {
  return ctxTx(ctx, async (tx) => {
    const s = await loadSession(tx, sessionId);
    if (!s || !(await accessFor(tx, ctx, s)).view) throw notFound();
    const r = await one<{ status: string; version: number; submit_key: string | null; submitted_at: Date | null; updated_at: Date }>(
      tx,
      "select status, version, submit_key, submitted_at, updated_at from attendance_registers where session_id=$1",
      [sessionId],
    );
    return r ?? { status: "none", version: 0, submit_key: null, submitted_at: null, updated_at: null };
  });
}

const correctionSchema = z.object({
  entryId: z.string().uuid(),
  newStatus: z.enum(MARKS),
  reason: z.string().trim().min(3, "attendance.error.reasonRequired").max(500),
});

/** Authorised correction of a submitted mark. The original submission is preserved. */
export async function correctEntry(ctx: WorkspaceCtx, input: unknown) {
  assertModule(ctx, "attendance");
  const d = parse(correctionSchema, input);
  await ctxTx(ctx, async (tx) => {
    const e = await one<{ id: string; status: Mark; session_id: string; reg_status: string; person_id: string }>(
      tx,
      `select ae.id, ae.status, ar.session_id, ar.status as reg_status, ae.person_id from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id
        where ae.id=$1 for update of ae`,
      [d.entryId],
    );
    if (!e) throw notFound();
    const s = (await loadSession(tx, e.session_id))!;
    const acc = await accessFor(tx, ctx, s);
    if (!acc.view) throw notFound();
    if (!acc.correct) throw forbidden();
    if (e.reg_status !== "submitted") throw conflict("attendance.error.notSubmitted");
    if (e.status === d.newStatus) return;
    await tx.query("insert into attendance_corrections (institution_id, entry_id, old_status, new_status, reason, corrected_by) values ($1,$2,$3,$4,$5,$6)", [
      ctx.institution.id,
      e.id,
      e.status,
      d.newStatus,
      d.reason,
      ctx.user.id,
    ]);
    await tx.query("update attendance_entries set status=$2, updated_at=now() where id=$1", [e.id, d.newStatus]);
    await tx.query("update attendance_registers set version=version+1, updated_at=now(), updated_by=$2 where session_id=$1", [e.session_id, ctx.user.id]);
    // The reason stays in the restricted correction record, not in the audit details.
    await audit(tx, ctx.institution.id, "attendance.corrected", "class_session", e.session_id, { entryId: e.id, from: e.status, to: d.newStatus });
    // An excused absence is still an absence, so that change needs no second message.
    if (d.newStatus === "absent") await noticeAbsent(tx, ctx, [e.person_id], s.date);
    else if (d.newStatus !== "excused") await noticeCorrected(tx, ctx, e.person_id, s.date);
  });
}

// ───────────── History and summaries ─────────────

export interface PersonAttendanceRow {
  date: string;
  start_time: string;
  section_name: string;
  course_name: string | null;
  status: Mark;
  corrected: boolean;
}

/** A learner's submitted marks (self, verified guardian with attendance permission, or staff). */
export async function personAttendance(ctx: WorkspaceCtx, personId: string, f: { from?: string; to?: string } = {}) {
  assertModule(ctx, "attendance");
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [personId]);
    if (!sp) throw notFound();
    const isSelf = ctx.isStudent && ctx.personId === personId;
    const guardian = ctx.guardianOf.find((g) => g.studentPersonId === personId && g.canViewAttendance);
    const staff = (can(ctx, "attendance.view") && inCampusScope(ctx, "attendance.view", sp.campus_id)) || (can(ctx, "students.view") && inCampusScope(ctx, "students.view", sp.campus_id));
    const teacherSections = ctx.teachingSectionIds;
    if (!isSelf && !guardian && !staff && !teacherSections.length) throw notFound();
    const limitToSections = !isSelf && !guardian && !staff ? teacherSections : null;
    const rows = await many<PersonAttendanceRow>(
      tx,
      `select cs.date, cs.start_time, s.name as section_name, co.name as course_name, ae.status,
              exists (select 1 from attendance_corrections c where c.entry_id=ae.id) as corrected
         from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
         join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled'
         join sections s on s.id=cs.section_id left join courses co on co.id=s.course_id
        where ae.person_id=$1 and ($2::date is null or cs.date >= $2) and ($3::date is null or cs.date <= $3)
          and ($4::uuid[] is null or cs.section_id = any($4))
        order by cs.date desc, cs.start_time desc limit 500`,
      [personId, f.from ?? null, f.to ?? null, limitToSections],
    );
    if (limitToSections && rows.length === 0) {
      const enrolled = await one(tx, "select 1 from enrollments where person_id=$1 and section_id = any($2::uuid[])", [personId, limitToSections]);
      if (!enrolled) throw notFound();
    }
    return { rows, summary: computeRate(rows.map((r) => r.status), rows.length ? 1 : 0) };
  });
}

/** Aggregate attendance for submitted registers in scope over a date range. */
export async function attendanceSummary(ctx: WorkspaceCtx, f: { from: string; to: string; campusId?: string; sectionId?: string }) {
  if (!can(ctx, "attendance.view")) throw forbidden();
  const scope = campusScope(ctx, "attendance.view");
  return ctxTx(ctx, async (tx) => {
    const rows = await many<{ campus_id: string; campus_name: string; kind: string; status: Mark; register_id: string }>(
      tx,
      `select s.campus_id, c.name as campus_name, s.kind, ae.status, ar.id as register_id
         from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
         join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled'
         join sections s on s.id=cs.section_id join campuses c on c.id=s.campus_id
        where cs.date between $1 and $2 and ($3::uuid[] is null or s.campus_id = any($3)) and ($4::uuid is null or s.campus_id=$4)
          and ($5::uuid is null or s.id=$5)`,
      [f.from, f.to, scope, f.campusId ?? null, f.sectionId ?? null],
    );
    const group = (pred: (r: (typeof rows)[number]) => boolean) => {
      const sel = rows.filter(pred);
      return computeRate(
        sel.map((r) => r.status),
        new Set(sel.map((r) => r.register_id)).size,
      );
    };
    const campuses = [...new Map(rows.map((r) => [r.campus_id, r.campus_name])).entries()].map(([id, name]) => ({
      id,
      name,
      // Daily (homeroom) registers and course-session registers are reported separately.
      daily: group((r) => r.campus_id === id && r.kind === "homeroom"),
      sessions: group((r) => r.campus_id === id && r.kind !== "homeroom"),
      all: group((r) => r.campus_id === id),
    }));
    return {
      daily: group((r) => r.kind === "homeroom"),
      sessions: group((r) => r.kind !== "homeroom"),
      all: group(() => true),
      campuses,
    };
  });
}

// ───────────── Portals (Today page) ─────────────

export interface PendingRegister {
  id: string;
  section_id: string;
  section_name: string;
  course_name: string | null;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  register_status: "draft" | "submitted" | null;
  /** Absent teacher(s) when the caller is the substitute for this session. */
  cover_for: string[];
}

/**
 * The caller's own scheduled sessions in a date range whose register is not submitted yet
 * (sections they teach on that date and still teach today, and sessions they cover while they may
 * still take the register; never future dates).
 */
export async function myPendingRegisters(ctx: WorkspaceCtx, from: string, to: string): Promise<PendingRegister[]> {
  assertModule(ctx, "attendance");
  if (!can(ctx, "attendance.take")) return [];
  const until = to > ctx.today ? ctx.today : to;
  if (from > until) return [];
  const coverSql = coverAccessSql(ctx, "cs", "$3", "$4::date");
  return ctxTx(ctx, async (tx) => {
    await ensureSessions(tx, ctx.institution.id, from, until);
    return many<PendingRegister>(
      tx,
      `select cs.id, cs.section_id, s.name as section_name, co.name as course_name, c.name as campus_name,
              cs.date, cs.start_time, cs.end_time, ar.status as register_status,
              case when ${coverSql} then coalesce((select array_agg(p.display_name order by p.display_name) from cover_assignments ca join people p on p.id=ca.absent_person_id
                                                    where ca.session_id=cs.id and ca.cover_person_id=$3 and ca.status='assigned'), '{}') else '{}' end as cover_for
         from class_sessions cs join sections s on s.id=cs.section_id and s.archived_at is null join campuses c on c.id=s.campus_id
         left join courses co on co.id=s.course_id left join attendance_registers ar on ar.session_id=cs.id
        where cs.date between $1 and $2 and cs.status='scheduled' and (ar.status is null or ar.status <> 'submitted')
          and (exists (select 1 from teaching_assignments ta join employee_profiles ep on ep.person_id=ta.person_id
                       where ta.section_id=s.id and ta.person_id=$3 and ep.status='active'
                         and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date)
                         and ta.start_date <= $4 and (ta.end_date is null or ta.end_date >= $4)) or ${coverSql})
        order by cs.date, cs.start_time, s.name`,
      [from, until, ctx.personId, ctx.today],
    );
  });
}

/**
 * Who can assign classes (shown to a teacher without classes): active owners and directors.
 * Names and roles only; no contact details.
 */
export async function classAssigners(ctx: WorkspaceCtx): Promise<{ name: string; roles: string[] }[]> {
  return ctxTx(ctx, (tx) =>
    many<{ name: string; roles: string[] }>(
      tx,
      `select p.display_name as name, array_agg(distinct rg.role order by rg.role) as roles
         from role_grants rg join memberships m on m.id=rg.membership_id and m.status='active' join people p on p.id=m.person_id
        where rg.revoked_at is null and rg.role in ('owner','director')
          and (rg.role='owner' or not exists (select 1 from employee_profiles ep where ep.person_id=m.person_id and ep.status='offboarded'))
        group by p.id, p.display_name order by min(case rg.role when 'owner' then 0 else 1 end), p.display_name limit 6`,
    ),
  );
}
