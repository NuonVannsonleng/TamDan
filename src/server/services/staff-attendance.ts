// Daily staff attendance (phase 3). People start unmarked: nobody is ever shown or counted as absent
// because a sheet wasn't filled in. Each row carries its own version, so two people can edit one
// sheet and only the rows that really collide are reported back. Correcting a saved entry needs a
// reason and is kept in staff_attendance_changes.
// Managers see employees in their campus scope; an employee sees only their own record.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { invalid, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, can, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { addDays, hhmm, isIsoDate, isoWeekday } from "@/lib/dates";
import { toCsv } from "@/lib/csv";
import { audit } from "./audit";

export const STAFF_STATUSES = ["present", "late", "half_day", "absent", "on_leave"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Stricter than isIsoDate: refuses days that don't exist, such as 30 February. */
export const realDate = (s: unknown): s is string => isIsoDate(s) && addDays(s, 0) === s;

/**
 * Employees a campus-scoped manager may see: assigned to one of their campuses, or to none yet
 * (the same rule as the staff directory). `ep` is employee_profiles; $n is the campus array or null.
 */
export const employeeScopeSql = (n: number) =>
  `($${n}::uuid[] is null
    or exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id = any($${n}::uuid[]))
    or not exists (select 1 from employee_campuses ec2 where ec2.person_id=ep.person_id))`;

/** Employed on some day between two dates ($a..$b). An offboarded record always has an end date. */
export const employedSql = (a: number, b: number) =>
  `(ep.start_date <= $${b}::date and (ep.end_date >= $${a}::date or (ep.end_date is null and ep.status='active')))`;

/** Report header lines in front of a CSV table, as in the other exports. */
export function csvWithMeta(ctx: WorkspaceCtx, meta: [string, string][], headers: string[], rows: unknown[][]): string {
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.institution.timezone, dateStyle: "short", timeStyle: "medium", hourCycle: "h23" }).format(new Date());
  const head = toCsv(["report", "value"], [["institution", ctx.institution.name], ["generated_at", `${local} (${ctx.institution.timezone})`], ...meta]);
  return head + "\r\n" + toCsv(headers, rows).replace(/^\uFEFF/, "");
}

function guard(ctx: WorkspaceCtx): string[] | null {
  assertModule(ctx, "staffAttendance");
  assertCan(ctx, "staffAttendance.manage");
  return campusScope(ctx, "staffAttendance.manage");
}

function checkCampus(scope: string[] | null, campusId: string | null | undefined): string | null {
  if (!campusId) return null;
  if (!UUID.test(campusId) || (scope && !scope.includes(campusId))) throw notFound();
  return campusId;
}

/** Campuses the caller may open a sheet for. */
export async function staffAttendanceCampuses(ctx: WorkspaceCtx): Promise<{ id: string; name: string }[]> {
  const scope = guard(ctx);
  return ctxTx(ctx, (tx) => many(tx, "select id, name from campuses where ($1::uuid[] is null or id = any($1::uuid[])) order by is_default desc, name", [scope]));
}

// ───────────── Daily sheet ─────────────

export interface StaffEntry {
  status: StaffStatus;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
  version: number;
}
export interface StaffSheetRow {
  personId: string;
  employeeNumber: string;
  displayName: string;
  localName: string | null;
  jobTitle: string;
  entry: StaffEntry | null;
  changes: number;
  /** Approved leave on this date: 1 = whole day, 0.5 = half. Never says which type. */
  leave: "full" | "half" | null;
}
export interface StaffSheet {
  date: string;
  campusId: string | null;
  rows: StaffSheetRow[];
  nonWorking: { kind: "weekday" | "holiday"; name: string | null } | null;
}

interface EntryRow {
  person_id: string;
  id: string;
  status: StaffStatus;
  check_in: string | null;
  check_out: string | null;
  note: string | null;
  version: number;
}
const toEntry = (e: Omit<EntryRow, "person_id" | "id">): StaffEntry => ({
  status: e.status,
  checkIn: hhmm(e.check_in) || null,
  checkOut: hhmm(e.check_out) || null,
  note: e.note,
  version: e.version,
});

/** Approved leave per person on a date, without the type. Empty when the leave module is off. */
async function leaveOn(tx: Queryable, ctx: WorkspaceCtx, date: string): Promise<Map<string, "full" | "half">> {
  if (!moduleEnabled(ctx, "leave")) return new Map();
  const rows = await many<{ person_id: string; whole: boolean }>(
    tx,
    `select d.person_id, sum(d.portion) >= 1 as whole from leave_request_days d join leave_requests r on r.id=d.request_id
      where d.date=$1 and r.status='approved' group by d.person_id`,
    [date],
  );
  return new Map(rows.map((r) => [r.person_id, r.whole ? "full" : "half"]));
}

export async function getStaffSheet(ctx: WorkspaceCtx, f: { date?: string; campusId?: string | null } = {}): Promise<StaffSheet> {
  const scope = guard(ctx);
  const date = f.date || ctx.today;
  if (!realDate(date)) throw invalid({ date: "v.date" });
  if (date > ctx.today) throw invalid({ date: "workforce.attendance.error.future" });
  const campusId = checkCampus(scope, f.campusId);
  return ctxTx(ctx, async (tx) => {
    const rows = await many<EntryRow & { employee_number: string; display_name: string; local_name: string | null; job_title: string; changes: number }>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name, p.local_name, ep.job_title,
              sa.id, sa.status, sa.check_in, sa.check_out, sa.note, sa.version,
              (select count(*)::int from staff_attendance_changes c where c.entry_id=sa.id) as changes
         from employee_profiles ep join people p on p.id=ep.person_id
         left join staff_attendance sa on sa.person_id=ep.person_id and sa.date=$1::date
        where ${employedSql(1, 1)} and ${employeeScopeSql(2)}
          and ($3::uuid is null or exists (select 1 from employee_campuses e3 where e3.person_id=ep.person_id and e3.campus_id=$3))
        order by p.display_name, ep.employee_number`,
      [date, scope, campusId],
    );
    const leave = await leaveOn(tx, ctx, date);
    const holiday = await one<{ name: string }>(tx, "select name from holidays where date=$1 and (campus_id is null or campus_id=$2) order by campus_id nulls first limit 1", [date, campusId]);
    return {
      date,
      campusId,
      nonWorking: holiday ? { kind: "holiday", name: holiday.name } : ctx.institution.working_days.includes(isoWeekday(date)) ? null : { kind: "weekday", name: null },
      rows: rows.map((r) => ({
        personId: r.person_id,
        employeeNumber: r.employee_number,
        displayName: r.display_name,
        localName: r.local_name,
        jobTitle: r.job_title,
        entry: r.id ? toEntry(r) : null,
        changes: r.changes,
        leave: leave.get(r.person_id) ?? null,
      })),
    };
  });
}

const timeText = z
  .union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "v.invalid")])
  .nullish()
  .transform((v) => v || null);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v.normalize("NFC") : null));

const sheetSchema = z.object({
  date: z.string().refine(realDate, "v.date"),
  rows: z
    .array(
      z.object({
        personId: z.string().uuid(),
        status: z.enum(STAFF_STATUSES),
        checkIn: timeText,
        checkOut: timeText,
        note: optText(500),
        /** Version of the entry this edit started from; null when the person was unmarked. */
        version: z.number().int().positive().nullable(),
        reason: optText(300),
      }),
    )
    .min(1, "workforce.attendance.error.nothing")
    .max(2000),
});
export type StaffSheetInput = z.input<typeof sheetSchema>;

export interface SheetResult {
  saved: { personId: string; entry: StaffEntry }[];
  /** Someone else saved a different entry first. Nothing was overwritten. */
  conflicts: { personId: string; current: StaffEntry }[];
  /** Rows that weren't saved, with a message key. */
  problems: { personId: string; field: "status" | "checkOut" | "reason"; key: string }[];
}

/** Times make no sense for a day away; they are left out instead of kept as leftovers. */
const AWAY: readonly StaffStatus[] = ["absent", "on_leave"];

/**
 * Save the given rows of one sheet. Rows are independent: a conflict or a missing reason on one
 * person never loses the others. Sending the same rows again after a lost response changes nothing.
 */
export async function saveStaffSheet(ctx: WorkspaceCtx, input: unknown): Promise<SheetResult> {
  const scope = guard(ctx);
  const parsed = sheetSchema.safeParse(input);
  if (!parsed.success) throw invalid(zodFields(parsed.error.issues));
  const { date, rows } = parsed.data;
  if (date > ctx.today) throw invalid({ date: "workforce.attendance.error.future" });
  const ids = rows.map((r) => r.personId);
  if (new Set(ids).size !== ids.length) throw invalid({ rows: "v.invalid" });

  return ctxTx(ctx, async (tx) => {
    const allowed = new Set(
      (
        await many<{ person_id: string }>(
          tx,
          `select ep.person_id from employee_profiles ep where ep.person_id = any($2::uuid[]) and ${employedSql(1, 1)} and ${employeeScopeSql(3)}`,
          [date, ids, scope],
        )
      ).map((r) => r.person_id),
    );
    if (!allowed.size) throw notFound();
    const out: SheetResult = { saved: [], conflicts: [], problems: [] };
    let created = 0;
    let changed = 0;
    // A fixed order, so two people saving the same sheet can't block each other.
    for (const r of [...rows].sort((a, b) => a.personId.localeCompare(b.personId))) {
      const problem = (field: SheetResult["problems"][number]["field"], key: string) => out.problems.push({ personId: r.personId, field, key });
      if (!allowed.has(r.personId)) {
        problem("status", "workforce.attendance.error.notOnSheet");
        continue;
      }
      const away = AWAY.includes(r.status);
      const next = { status: r.status, checkIn: away ? null : r.checkIn, checkOut: away ? null : r.checkOut, note: r.note };
      if (next.checkIn && next.checkOut && next.checkOut <= next.checkIn) {
        problem("checkOut", "v.timeOrder");
        continue;
      }
      const load = () =>
        one<EntryRow>(tx, "select person_id, id, status, check_in, check_out, note, version from staff_attendance where person_id=$1 and date=$2 for update", [r.personId, date]);
      let cur = await load();
      if (!cur && r.version === null) {
        const ins = await one<{ version: number }>(
          tx,
          `insert into staff_attendance (institution_id, person_id, date, status, check_in, check_out, note, recorded_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (institution_id, person_id, date) do nothing returning version`,
          [ctx.institution.id, r.personId, date, next.status, next.checkIn, next.checkOut, next.note, ctx.user.id],
        );
        if (ins) {
          created++;
          out.saved.push({ personId: r.personId, entry: { ...next, version: ins.version } });
          continue;
        }
        cur = await load(); // Someone saved this person a moment ago.
      }
      if (!cur) {
        problem("status", "workforce.attendance.error.notOnSheet");
        continue;
      }
      const now = toEntry(cur);
      const fields = (["status", "checkIn", "checkOut", "note"] as const).filter((k) => now[k] !== next[k]);
      if (!fields.length) {
        out.saved.push({ personId: r.personId, entry: now });
        continue;
      }
      if (r.version !== cur.version) {
        out.conflicts.push({ personId: r.personId, current: now });
        continue;
      }
      if (!r.reason) {
        problem("reason", "workforce.attendance.error.reason");
        continue;
      }
      await tx.query("update staff_attendance set status=$2, check_in=$3, check_out=$4, note=$5, version=version+1, recorded_by=$6, recorded_at=now() where id=$1", [
        cur.id,
        next.status,
        next.checkIn,
        next.checkOut,
        next.note,
        ctx.user.id,
      ]);
      const values = (e: Omit<StaffEntry, "version">) => JSON.stringify({ status: e.status, check_in: e.checkIn, check_out: e.checkOut, note: e.note });
      await tx.query("insert into staff_attendance_changes (institution_id, entry_id, old_values, new_values, reason, changed_by) values ($1,$2,$3,$4,$5,$6)", [
        ctx.institution.id,
        cur.id,
        values(now),
        values(next),
        r.reason,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "staff_attendance.changed", "staff_attendance", cur.id, { fields });
      changed++;
      out.saved.push({ personId: r.personId, entry: { ...next, version: cur.version + 1 } });
    }
    if (created || changed) await audit(tx, ctx.institution.id, "staff_attendance.saved", null, null, { date, created, changed });
    return out;
  });
}

// ───────────── Month ─────────────

export interface StaffCounts {
  present: number;
  late: number;
  half_day: number;
  absent: number;
  on_leave: number;
  /** Working days up to today without an entry. Shown as "not marked", never as absent. */
  unmarked: number;
}
export interface StaffMonthRow extends StaffCounts {
  personId: string;
  employeeNumber: string;
  displayName: string;
  localName: string | null;
  jobTitle: string;
}

export function monthBounds(ctx: WorkspaceCtx, month: string | undefined): { month: string; from: string; to: string } {
  const m = month || ctx.today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw invalid({ month: "v.invalid" });
  if (m > ctx.today.slice(0, 7)) throw invalid({ month: "workforce.attendance.error.future" });
  return { month: m, from: `${m}-01`, to: addDays(`${addDays(`${m}-01`, 31).slice(0, 7)}-01`, -1) };
}

interface MonthPerson {
  person_id: string;
  employee_number: string;
  display_name: string;
  local_name: string | null;
  job_title: string;
  start_date: string;
  end_date: string | null;
  campus_ids: string[];
}

async function monthCounts(tx: Queryable, ctx: WorkspaceCtx, people: MonthPerson[], from: string, to: string): Promise<StaffMonthRow[]> {
  const entries = await many<{ person_id: string; date: string; status: StaffStatus }>(
    tx,
    "select person_id, date, status from staff_attendance where date between $1 and $2 and person_id = any($3::uuid[])",
    [from, to, people.map((p) => p.person_id)],
  );
  const by = new Map<string, Map<string, StaffStatus>>();
  for (const e of entries) {
    const m = by.get(e.person_id) ?? new Map<string, StaffStatus>();
    m.set(e.date, e.status);
    by.set(e.person_id, m);
  }
  const off = new Map<string, Set<string | null>>();
  for (const h of await many<{ date: string; campus_id: string | null }>(tx, "select date, campus_id from holidays where date between $1 and $2", [from, to]))
    off.set(h.date, (off.get(h.date) ?? new Set()).add(h.campus_id));
  const last = to < ctx.today ? to : ctx.today;
  const days: string[] = [];
  for (let d = from; d <= last; d = addDays(d, 1)) if (ctx.institution.working_days.includes(isoWeekday(d)) && !off.get(d)?.has(null)) days.push(d);
  return people.map((p) => {
    const mine = by.get(p.person_id) ?? new Map<string, StaffStatus>();
    const c: StaffCounts = { present: 0, late: 0, half_day: 0, absent: 0, on_leave: 0, unmarked: 0 };
    for (const s of mine.values()) c[s]++;
    for (const d of days) {
      if (mine.has(d) || d < p.start_date || (p.end_date && d > p.end_date)) continue;
      // A campus holiday counts for a person only when every campus they work at is closed.
      const closed = off.get(d);
      if (closed && p.campus_ids.length && p.campus_ids.every((x) => closed.has(x))) continue;
      c.unmarked++;
    }
    return { personId: p.person_id, employeeNumber: p.employee_number, displayName: p.display_name, localName: p.local_name, jobTitle: p.job_title, ...c };
  });
}

const PERSON_COLUMNS = `ep.person_id, ep.employee_number, p.display_name, p.local_name, ep.job_title, ep.start_date, ep.end_date,
  coalesce((select array_agg(ec4.campus_id) from employee_campuses ec4 where ec4.person_id=ep.person_id), '{}') as campus_ids`;

export async function staffMonthSummary(ctx: WorkspaceCtx, f: { month?: string; campusId?: string | null } = {}) {
  const scope = guard(ctx);
  const { month, from, to } = monthBounds(ctx, f.month);
  const campusId = checkCampus(scope, f.campusId);
  return ctxTx(ctx, async (tx) => {
    const people = await many<MonthPerson>(
      tx,
      `select ${PERSON_COLUMNS} from employee_profiles ep join people p on p.id=ep.person_id
        where ${employedSql(1, 2)} and ${employeeScopeSql(3)}
          and ($4::uuid is null or exists (select 1 from employee_campuses e3 where e3.person_id=ep.person_id and e3.campus_id=$4))
        order by p.display_name, ep.employee_number`,
      [from, to, scope, campusId],
    );
    const campus = campusId ? await one<{ name: string }>(tx, "select name from campuses where id=$1", [campusId]) : null;
    if (campusId && !campus) throw notFound();
    return { month, from, to, campusId, campusName: campus?.name ?? null, rows: await monthCounts(tx, ctx, people, from, to) };
  });
}

export async function staffMonthCsv(ctx: WorkspaceCtx, f: { month?: string; campusId?: string | null }): Promise<{ filename: string; csv: string }> {
  const s = await staffMonthSummary(ctx, f);
  await audit(null, ctx.institution.id, "export.staff_attendance", null, null, { month: s.month, rows: s.rows.length }, ctx.user.id);
  return {
    filename: `staff-attendance-${s.month}.csv`,
    csv: csvWithMeta(
      ctx,
      [
        ["filter_month", s.month],
        ["filter_campus", s.campusName ?? "all"],
      ],
      ["employee_number", "display_name", "job_title", "present", "late", "half_day", "absent", "on_leave", "not_marked"],
      s.rows.map((r) => [r.employeeNumber, r.displayName, r.jobTitle, r.present, r.late, r.half_day, r.absent, r.on_leave, r.unmarked]),
    ),
  };
}

export interface StaffDay extends StaffEntry {
  date: string;
  changes: { from: Partial<StaffEntry>; to: Partial<StaffEntry>; reason: string; by: string | null; at: Date }[];
}

/** One person's month: for a manager in scope, or for the employee themselves (read-only). */
export async function staffPersonMonth(ctx: WorkspaceCtx, personId: string, monthInput?: string) {
  assertModule(ctx, "staffAttendance");
  if (!UUID.test(personId)) throw notFound();
  const self = ctx.isEmployee && personId === ctx.personId;
  const manager = can(ctx, "staffAttendance.manage");
  if (!self && !manager) throw notFound();
  const { month, from, to } = monthBounds(ctx, monthInput);
  return ctxTx(ctx, async (tx) => {
    const scope = self ? null : campusScope(ctx, "staffAttendance.manage");
    const person = await one<MonthPerson>(
      tx,
      `select ${PERSON_COLUMNS} from employee_profiles ep join people p on p.id=ep.person_id where ep.person_id=$1 and ${employeeScopeSql(2)}`,
      [personId, scope],
    );
    if (!person) throw notFound();
    const [summary] = await monthCounts(tx, ctx, [person], from, to);
    const rows = await many<EntryRow & { date: string }>(
      tx,
      "select id, person_id, date, status, check_in, check_out, note, version from staff_attendance where person_id=$1 and date between $2 and $3 order by date desc",
      [personId, from, to],
    );
    type Stored = { status?: StaffStatus; check_in?: string | null; check_out?: string | null; note?: string | null };
    const changes = await many<{ entry_id: string; old_values: Stored; new_values: Stored; reason: string; by_name: string | null; created_at: Date }>(
      tx,
      `select c.entry_id, c.old_values, c.new_values, c.reason, u.display_name as by_name, c.created_at
         from staff_attendance_changes c left join users u on u.id=c.changed_by where c.entry_id = any($1::uuid[]) order by c.created_at desc`,
      [rows.map((r) => r.id)],
    );
    const val = (v: Stored): Partial<StaffEntry> => ({ status: v.status, checkIn: v.check_in ?? null, checkOut: v.check_out ?? null, note: v.note ?? null });
    const days: StaffDay[] = rows.map((r) => ({
      ...toEntry(r),
      date: r.date,
      changes: changes
        .filter((c) => c.entry_id === r.id)
        // The person sees what changed and why; who recorded it stays with the managers.
        .map((c) => ({ from: val(c.old_values), to: val(c.new_values), reason: c.reason, by: manager ? c.by_name : null, at: c.created_at })),
    }));
    return { month, from, to, viewer: manager ? ("manager" as const) : ("self" as const), person: summary, days };
  });
}
