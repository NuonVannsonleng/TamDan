// Cover for class sessions whose teacher has approved leave.
// - People arranging cover (cover.manage) learn that someone is away and when. Nothing in this file
//   ever selects a leave type, a reason or a decision note, so no caller can receive one.
// - An assignment gives the substitute one thing: that session's register, from the session date
//   until COVER_GRACE_DAYS later (enforced in attendance.ts through coverAccess()).
// - A leave request counts from its first to its last date, weekends included: a class that meets on
//   a non-working day in between has no teacher either.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { ROLES, ROLE_PERMISSIONS } from "@/lib/permissions";
import { addDays, isIsoDate } from "@/lib/dates";
import { ensureSessions } from "./academics";
import { audit } from "./audit";

/** A substitute can open the register from the session date until this many days later. */
export const COVER_GRACE_DAYS = 3;
/** How far ahead the cover page can look. */
export const COVER_RANGES = [7, 28, 90] as const;

const uuid = z.string().uuid();

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Shared SQL (constants only, never user input) ─────────────

/** Half days are decided by when the class starts: before 12:00 is morning. */
const awayAt = (lr: string, cs: string) =>
  `(${cs}.date between ${lr}.start_date and ${lr}.end_date and (${lr}.day_part='full' or (${lr}.day_part='am' and ${cs}.start_time < '12:00') or (${lr}.day_part='pm' and ${cs}.start_time >= '12:00')))`;

/** For a possible substitute any overlap counts, so a class running past noon clashes with an afternoon off. */
const awayDuring = (lr: string, cs: string) =>
  `(${cs}.date between ${lr}.start_date and ${lr}.end_date and (${lr}.day_part='full' or (${lr}.day_part='am' and ${cs}.start_time < '12:00') or (${lr}.day_part='pm' and ${cs}.end_time > '12:00')))`;

const teaches = (person: string, cs: string) =>
  `exists (select 1 from teaching_assignments ta where ta.section_id=${cs}.section_id and ta.person_id=${person} and ta.start_date <= ${cs}.date and (ta.end_date is null or ta.end_date >= ${cs}.date))`;

const TAKE_ROLES = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes("attendance.take"))
  .map((r) => `'${r}'`)
  .join(",");

/** Can this employee open a register in TamDan at all? */
const registerAccess = (ep: string) =>
  `case when ${ep}.status <> 'active' then 'left'
        when exists (select 1 from memberships m join role_grants g on g.membership_id=m.id and g.revoked_at is null
                      where m.person_id=${ep}.person_id and m.status='active' and g.role in (${TAKE_ROLES})) then 'ok'
        when exists (select 1 from memberships m where m.person_id=${ep}.person_id and m.status='active') then 'noRole'
        else 'noAccount' end`;

export type RegisterAccess = "ok" | "noRole" | "noAccount" | "left";

/** Materialise sessions for a range of any length (ensureSessions handles 62 days at a time). */
export async function ensureSessionRange(tx: Queryable, institutionId: string, from: string, to: string) {
  for (let f = from; f <= to; f = addDays(f, 63)) {
    const end = addDays(f, 62);
    await ensureSessions(tx, institutionId, f, end < to ? end : to);
  }
}

// ───────────── Sessions without their teacher ─────────────

export interface AwaySession {
  session_id: string;
  section_name: string;
  course_name: string | null;
  campus_id: string;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  room_name: string | null;
  register_status: "draft" | "submitted" | null;
  absent_person_id: string;
  absent_name: string;
  away_from: string;
  away_to: string;
  /** Others teaching this section that day. */
  other_teachers: string[];
  cover: { id: string; person_id: string; name: string; register_access: RegisterAccess; note: string | null } | null;
  /** Today or later, no substitute yet and no submitted register. */
  needs_cover: boolean;
  can_assign: boolean;
}

/** Internal row: the request id stays on the server and is never sent to people arranging cover. */
type AwayRow = AwaySession & { leave_request_id: string };
const publicRow = ({ leave_request_id: _id, ...s }: AwayRow): AwaySession => s;

/** `where` comes from this module and leave.ts only, never from input; $1 is always today. */
export async function awaySessions(tx: Queryable, today: string, where: string, params: unknown[]): Promise<AwayRow[]> {
  const rows = await many<Omit<AwayRow, "needs_cover" | "can_assign">>(
    tx,
    `select lr.id as leave_request_id, cs.id as session_id, s.name as section_name, co.name as course_name, s.campus_id, c.name as campus_name, cs.date, cs.start_time, cs.end_time,
            r.name as room_name, ar.status as register_status, lr.person_id as absent_person_id, ap.display_name as absent_name,
            lr.start_date as away_from, lr.end_date as away_to,
            coalesce((select array_agg(distinct p2.display_name) from teaching_assignments t2 join people p2 on p2.id=t2.person_id
                       where t2.section_id=s.id and t2.person_id <> lr.person_id and t2.start_date <= cs.date and (t2.end_date is null or t2.end_date >= cs.date)), '{}') as other_teachers,
            case when ca.id is null then null else json_build_object('id', ca.id, 'person_id', ca.cover_person_id, 'name', cp.display_name, 'register_access', ${registerAccess("cep")}, 'note', ca.note) end as cover
       from leave_requests lr
       join people ap on ap.id=lr.person_id
       join class_sessions cs on cs.status='scheduled' and ${awayAt("lr", "cs")} and ${teaches("lr.person_id", "cs")}
       join sections s on s.id=cs.section_id and s.archived_at is null
       join campuses c on c.id=s.campus_id
       left join courses co on co.id=s.course_id left join rooms r on r.id=cs.room_id
       left join attendance_registers ar on ar.session_id=cs.id
       left join cover_assignments ca on ca.session_id=cs.id and ca.absent_person_id=lr.person_id and ca.status='assigned'
       left join employee_profiles cep on cep.person_id=ca.cover_person_id left join people cp on cp.id=ca.cover_person_id
      where $1::date is not null and ${where}
      order by cs.date, cs.start_time, s.name, ap.display_name`,
    [today, ...params],
  );
  return rows.map((r) => ({
    ...r,
    needs_cover: !r.cover && r.date >= today && r.register_status !== "submitted",
    can_assign: r.date >= addDays(today, -COVER_GRACE_DAYS) && r.register_status !== "submitted",
  }));
}

export interface CoverList {
  from: string;
  to: string;
  rows: AwaySession[];
  uncovered: number;
  /** Someone's leave runs past the end of this range. */
  continues: boolean;
}

/** Upcoming sessions whose teacher is away, uncovered first. */
export async function listCoverSessions(ctx: WorkspaceCtx, f: { days?: number; campusId?: string; state?: "uncovered" | "covered" } = {}): Promise<CoverList> {
  assertModule(ctx, "leave");
  assertCan(ctx, "cover.manage");
  const scope = campusScope(ctx, "cover.manage");
  const days = COVER_RANGES.find((d) => d === f.days) ?? 28;
  const from = ctx.today;
  const to = addDays(from, days - 1);
  const campusId = f.campusId && uuid.safeParse(f.campusId).success ? f.campusId : null;
  return ctxTx(ctx, async (tx) => {
    await ensureSessionRange(tx, ctx.institution.id, from, to);
    const all = await awaySessions(tx, ctx.today, "lr.status='approved' and cs.date between $2 and $3 and ($4::uuid[] is null or s.campus_id = any($4)) and ($5::uuid is null or s.campus_id=$5)", [from, to, scope, campusId]);
    const later = await one(
      tx,
      `select 1 from leave_requests lr where lr.status='approved' and lr.end_date > $1
          and exists (select 1 from teaching_assignments ta join sections s on s.id=ta.section_id and s.archived_at is null
                       where ta.person_id=lr.person_id and (ta.end_date is null or ta.end_date > $1)
                         and ($2::uuid[] is null or s.campus_id = any($2)) and ($3::uuid is null or s.campus_id=$3)) limit 1`,
      [to, scope, campusId],
    );
    const rows = all.map(publicRow).filter((r) => (f.state === "uncovered" ? r.needs_cover : f.state === "covered" ? !!r.cover : true));
    // Stable sort: date order is kept inside each group.
    rows.sort((a, b) => Number(b.needs_cover) - Number(a.needs_cover));
    return { from, to, rows, uncovered: all.filter((r) => r.needs_cover).length, continues: !!later };
  });
}

/** One session of an absent teacher, within the caller's campus scope. Otherwise "not found". */
async function loadAwaySession(tx: Queryable, ctx: WorkspaceCtx, sessionId: string, absentPersonId: string): Promise<AwayRow> {
  if (!uuid.safeParse(sessionId).success || !uuid.safeParse(absentPersonId).success) throw notFound();
  const [s] = await awaySessions(tx, ctx.today, "lr.status='approved' and cs.id=$2 and lr.person_id=$3", [sessionId, absentPersonId]);
  if (!s || !inCampusScope(ctx, "cover.manage", s.campus_id)) throw notFound();
  return s;
}

// ───────────── Substitutes ─────────────

export interface CoverReason {
  kind: "away" | "teaches" | "covers";
  section: string | null;
  start: string | null;
  end: string | null;
}
export interface CoverCandidate {
  person_id: string;
  name: string;
  job_title: string;
  register_access: RegisterAccess;
  /** Already teaches this class with the absent person. */
  teaches_this: boolean;
  reasons: CoverReason[];
}

async function candidates(tx: Queryable, ctx: WorkspaceCtx, s: AwaySession, personId: string | null): Promise<CoverCandidate[]> {
  type Clash = { campus_id: string; section: string; start: string; end: string };
  const overlap = "c2.date=cs.date and c2.status='scheduled' and c2.id <> cs.id and c2.start_time < cs.end_time and cs.start_time < c2.end_time";
  const clashJson = "json_build_object('campus_id', s2.campus_id, 'section', s2.name, 'start', c2.start_time, 'end', c2.end_time) order by c2.start_time";
  const rows = await many<Omit<CoverCandidate, "reasons"> & { away: boolean; own: Clash[]; covering: Clash[] }>(
    tx,
    `select ep.person_id, p.display_name as name, ep.job_title, ${registerAccess("ep")} as register_access, ${teaches("ep.person_id", "cs")} as teaches_this,
            exists (select 1 from leave_requests lr where lr.person_id=ep.person_id and lr.status='approved' and ${awayDuring("lr", "cs")}) as away,
            coalesce((select json_agg(${clashJson}) from class_sessions c2 join sections s2 on s2.id=c2.section_id and s2.archived_at is null
                       where ${overlap} and ${teaches("ep.person_id", "c2")}), '[]') as own,
            coalesce((select json_agg(${clashJson}) from cover_assignments ca join class_sessions c2 on c2.id=ca.session_id join sections s2 on s2.id=c2.section_id
                       where ca.cover_person_id=ep.person_id and ca.status='assigned' and ${overlap}), '[]') as covering
       from employee_profiles ep join people p on p.id=ep.person_id join class_sessions cs on cs.id=$1
      where ep.is_educator and ep.status='active' and (ep.end_date is null or ep.end_date >= cs.date) and ep.person_id <> $2
        and exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id=$3)
        and ($4::uuid is null or ep.person_id=$4)
      order by p.display_name`,
    [s.session_id, s.absent_person_id, s.campus_id, personId],
  );
  // A class on a campus outside the caller's scope is reported by its time only.
  const reason = (kind: "teaches" | "covers") => (c: Clash): CoverReason => ({
    kind,
    section: inCampusScope(ctx, "cover.manage", c.campus_id) ? c.section : null,
    start: c.start,
    end: c.end,
  });
  return rows.map(({ away, own, covering, ...r }) => ({
    ...r,
    reasons: [...(away ? [{ kind: "away" as const, section: null, start: null, end: null }] : []), ...own.map(reason("teaches")), ...covering.map(reason("covers"))],
  }));
}

const accessRank = (c: CoverCandidate) => (c.register_access === "ok" ? 0 : 1);

/** Who can cover this session, and why the other educators on the campus can't. */
export async function getCoverOptions(ctx: WorkspaceCtx, sessionId: string, absentPersonId: string) {
  assertModule(ctx, "leave");
  assertCan(ctx, "cover.manage");
  return ctxTx(ctx, async (tx) => {
    const session = await loadAwaySession(tx, ctx, sessionId, absentPersonId);
    await ensureSessions(tx, ctx.institution.id, session.date, session.date);
    const all = await candidates(tx, ctx, session, null);
    return {
      session: publicRow(session),
      // People who can take the register come first.
      available: all.filter((c) => !c.reasons.length).sort((a, b) => accessRank(a) - accessRank(b)),
      unavailable: all.filter((c) => c.reasons.length),
    };
  });
}

/** Lock both people so leave decisions and other cover changes for them wait their turn. */
async function lockPeople(tx: Queryable, ids: string[]) {
  await many(tx, "select person_id from employee_profiles where person_id = any($1::uuid[]) order by person_id for update", [ids]);
}

const assignSchema = z.object({
  sessionId: uuid,
  absentPersonId: uuid,
  coverPersonId: z.string().uuid("leave.cover.error.choose"),
  /** The assignment the caller was looking at; empty when there was none. */
  currentCoverId: z
    .union([z.literal(""), uuid])
    .optional()
    .transform((v) => v || null),
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null)),
});

/** Assign or change the substitute. Repeating the same assignment returns the existing one. */
export async function assignCover(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; registerAccess: RegisterAccess; replayed: boolean }> {
  assertModule(ctx, "leave");
  assertCan(ctx, "cover.manage");
  const d = parse(assignSchema, input);
  if (d.coverPersonId === d.absentPersonId) throw invalid({ coverPersonId: "leave.cover.error.samePerson" });
  try {
    return await ctxTx(ctx, async (tx) => {
      await loadAwaySession(tx, ctx, d.sessionId, d.absentPersonId);
      await lockPeople(tx, [d.absentPersonId, d.coverPersonId]);
      // Read again under the lock: the leave or the cover may have just changed.
      const s = await loadAwaySession(tx, ctx, d.sessionId, d.absentPersonId);
      if (s.register_status === "submitted") throw conflict("leave.cover.error.submitted");
      if (!s.can_assign) throw conflict("leave.cover.error.tooOld");
      if (s.cover?.person_id === d.coverPersonId && s.cover.note === d.note) return { id: s.cover.id, registerAccess: s.cover.register_access, replayed: true };
      if ((s.cover?.id ?? null) !== d.currentCoverId) throw conflict("leave.cover.error.changed");
      await ensureSessions(tx, ctx.institution.id, s.date, s.date);
      const [c] = await candidates(tx, ctx, s, d.coverPersonId);
      // Unknown people, other institutions' people and non-educators all get the same answer.
      if (!c) throw invalid({ coverPersonId: "leave.cover.error.notEligible" });
      if (c.reasons.length) throw conflict(c.reasons[0].kind === "away" ? "leave.cover.error.away" : "leave.cover.error.clash", { reasons: c.reasons });
      if (s.cover) await endCover(tx, ctx, s.cover.id, "replaced");
      const r = await one<{ id: string }>(
        tx,
        "insert into cover_assignments (institution_id, session_id, absent_person_id, cover_person_id, leave_request_id, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
        [ctx.institution.id, s.session_id, s.absent_person_id, d.coverPersonId, s.leave_request_id, d.note, ctx.user.id],
      );
      await audit(tx, ctx.institution.id, "cover.assigned", "class_session", s.session_id, { coverId: r!.id, coverPersonId: d.coverPersonId, replaced: s.cover?.id ?? null });
      return { id: r!.id, registerAccess: c.register_access, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "cover_assignments_active_uq")) throw conflict("leave.cover.error.changed");
    throw e;
  }
}

async function endCover(tx: Queryable, ctx: WorkspaceCtx, coverId: string, reason: string | null) {
  await tx.query("update cover_assignments set status='cancelled', cancelled_by=$2, cancelled_at=now(), cancel_reason=$3 where id=$1 and status='assigned'", [coverId, ctx.user.id, reason]);
}

/** Cancel one assignment. The substitute loses access to the register at their next request. */
export async function cancelCover(ctx: WorkspaceCtx, coverId: string): Promise<void> {
  assertModule(ctx, "leave");
  assertCan(ctx, "cover.manage");
  if (!uuid.safeParse(coverId).success) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const c = await one<{ id: string; status: string; session_id: string; campus_id: string }>(
      tx,
      `select ca.id, ca.status, ca.session_id, s.campus_id from cover_assignments ca join class_sessions cs on cs.id=ca.session_id join sections s on s.id=cs.section_id
        where ca.id=$1 for update of ca`,
      [coverId],
    );
    if (!c || !inCampusScope(ctx, "cover.manage", c.campus_id)) throw notFound();
    if (c.status === "cancelled") return;
    await endCover(tx, ctx, c.id, "cancelled");
    await audit(tx, ctx.institution.id, "cover.cancelled", "class_session", c.session_id, { coverId: c.id });
  });
}

/** Leave was cancelled: its substitutes are no longer needed today or later. Returns how many ended. */
export async function cancelCoverForLeave(tx: Queryable, ctx: WorkspaceCtx, requestId: string): Promise<number> {
  const rows = await many<{ id: string; session_id: string }>(
    tx,
    `select ca.id, ca.session_id from cover_assignments ca join class_sessions cs on cs.id=ca.session_id
      where ca.leave_request_id=$1 and ca.status='assigned' and cs.date >= $2 for update of ca`,
    [requestId, ctx.today],
  );
  for (const r of rows) {
    await endCover(tx, ctx, r.id, "leave_cancelled");
    await audit(tx, ctx.institution.id, "cover.cancelled", "class_session", r.session_id, { coverId: r.id });
  }
  return rows.length;
}

/** Sessions this person has agreed to cover during a leave request (today or later). */
export async function coversDuring(tx: Queryable, ctx: WorkspaceCtx, requestId: string) {
  return many<{ id: string; session_id: string; section_name: string; date: string; start_time: string; end_time: string }>(
    tx,
    `select ca.id, ca.session_id, s.name as section_name, cs.date, cs.start_time, cs.end_time
       from leave_requests lr join cover_assignments ca on ca.cover_person_id=lr.person_id and ca.status='assigned'
       join class_sessions cs on cs.id=ca.session_id and cs.status='scheduled' and ${awayDuring("lr", "cs")} join sections s on s.id=cs.section_id
      where lr.id=$1 and cs.date >= $2 order by cs.date, cs.start_time`,
    [requestId, ctx.today],
  );
}

/** A substitute goes on leave: the classes they were covering need someone else again. */
export async function releaseCovers(tx: Queryable, ctx: WorkspaceCtx, requestId: string): Promise<number> {
  const rows = await coversDuring(tx, ctx, requestId);
  for (const r of rows) {
    await endCover(tx, ctx, r.id, "substitute_away");
    await audit(tx, ctx.institution.id, "cover.cancelled", "class_session", r.session_id, { coverId: r.id });
  }
  return rows.length;
}

// ───────────── What the substitute sees ─────────────

/**
 * SQL condition: the caller is the active substitute for session `cs` and today is inside the access
 * window. Returns "false" when the module is off or the caller can't take attendance.
 */
export function coverAccessSql(ctx: WorkspaceCtx, cs: string, person: string, today: string): string {
  if (!moduleEnabled(ctx, "leave") || !can(ctx, "attendance.take")) return "false";
  return `(${cs}.date <= ${today} and ${cs}.date >= ${today}::date - ${COVER_GRACE_DAYS}
     and exists (select 1 from cover_assignments cva join employee_profiles cvp on cvp.person_id=cva.cover_person_id and cvp.status='active'
                  where cva.session_id=${cs}.id and cva.cover_person_id=${person} and cva.status='assigned'))`;
}

export async function coverAccess(tx: Queryable, ctx: WorkspaceCtx, sessionId: string): Promise<boolean> {
  const cond = coverAccessSql(ctx, "cs", "$2", "$3::date");
  if (cond === "false") return false;
  return !!(await one(tx, `select 1 from class_sessions cs where cs.id=$1 and ${cond}`, [sessionId, ctx.personId, ctx.today]));
}

export interface SessionCover {
  cover_person_id: string;
  cover_name: string;
  absent_name: string;
}

/** Active cover of the given sessions. Callers must have checked that they may see the sessions. */
export async function coversOf(tx: Queryable, ctx: WorkspaceCtx, sessionIds: string[]): Promise<Map<string, SessionCover[]>> {
  const out = new Map<string, SessionCover[]>();
  if (!sessionIds.length || !moduleEnabled(ctx, "leave")) return out;
  const rows = await many<SessionCover & { session_id: string }>(
    tx,
    `select ca.session_id, ca.cover_person_id, cp.display_name as cover_name, ap.display_name as absent_name
       from cover_assignments ca join people cp on cp.id=ca.cover_person_id join people ap on ap.id=ca.absent_person_id
      where ca.status='assigned' and ca.session_id = any($1::uuid[]) order by ap.display_name`,
    [sessionIds],
  );
  for (const { session_id, ...r } of rows) out.set(session_id, [...(out.get(session_id) ?? []), r]);
  return out;
}

export interface MyCover {
  id: string;
  section_id: string;
  section_name: string;
  section_kind: string;
  course_code: string | null;
  course_name: string | null;
  campus_id: string;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  room_name: string | null;
  status: "scheduled" | "cancelled";
  cancel_reason: string | null;
  is_one_off: boolean;
  teachers: string[];
  register_status: "draft" | "submitted" | null;
  absent_name: string;
  note: string | null;
  can_open_register: boolean;
}

/** Sessions the caller covers in a date range (Today and timetable). Empty when the module is off. */
export async function myCoverSessions(ctx: WorkspaceCtx, from: string, to: string): Promise<MyCover[]> {
  if (!moduleEnabled(ctx, "leave") || !ctx.isEmployee || !isIsoDate(from) || !isIsoDate(to)) return [];
  return ctxTx(ctx, (tx) =>
    many<MyCover>(
      tx,
      `select cs.id, cs.section_id, s.name as section_name, s.kind as section_kind, co.code as course_code, co.name as course_name, s.campus_id, c.name as campus_name,
              cs.date, cs.start_time, cs.end_time, r.name as room_name, cs.status, cs.cancel_reason, cs.is_one_off,
              array[ap.display_name] as teachers, ar.status as register_status, ap.display_name as absent_name, ca.note,
              (cs.status='scheduled' and ${coverAccessSql(ctx, "cs", "$1", "$4::date")}) as can_open_register
         from cover_assignments ca join class_sessions cs on cs.id=ca.session_id join sections s on s.id=cs.section_id and s.archived_at is null
         join campuses c on c.id=s.campus_id join people ap on ap.id=ca.absent_person_id
         left join courses co on co.id=s.course_id left join rooms r on r.id=cs.room_id left join attendance_registers ar on ar.session_id=cs.id
        where ca.cover_person_id=$1 and ca.status='assigned' and cs.date between $2 and $3 and $4::date is not null
        order by cs.date, cs.start_time, s.name`,
      [ctx.personId, from, to, ctx.today],
    ),
  );
}

/**
 * Who covers what in a date range, for marking a timetable: the caller's own absences, plus every
 * session on campuses where they may see registers or arrange cover.
 */
export async function visibleCovers(ctx: WorkspaceCtx, from: string, to: string): Promise<Map<string, SessionCover[]>> {
  if (!moduleEnabled(ctx, "leave")) return new Map();
  const scopes = (["attendance.view", "cover.manage"] as const).filter((p) => can(ctx, p)).map((p) => campusScope(ctx, p));
  const all = scopes.some((s) => s === null);
  const campuses = scopes.flatMap((s) => s ?? []);
  return ctxTx(ctx, async (tx) => {
    const ids = await many<{ id: string }>(
      tx,
      `select distinct cs.id from cover_assignments ca join class_sessions cs on cs.id=ca.session_id join sections s on s.id=cs.section_id
        where ca.status='assigned' and cs.date between $1 and $2 and (ca.absent_person_id=$3 or $4 or s.campus_id = any($5::uuid[]))`,
      [from, to, ctx.personId, all, campuses],
    );
    return coversOf(tx, ctx, ids.map((r) => r.id));
  });
}
