// Staff leave: types, allowances, requests and decisions.
// - TamDan suggests no legal entitlement: every type and allowance is entered by the institution.
// - Working days are the institution's working days minus holidays, frozen when a request is sent.
// - Leave types, reasons and notes go to the person themselves and to leave.manage only. Audit
//   details never name the type, because directors can read the audit log.
// - Nobody decides, cancels or sets an allowance for their own leave, whatever their role.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { addDays, isIsoDate, isoWeekday } from "@/lib/dates";
import { audit } from "./audit";
import { likeTerm } from "./students";
import { awaySessions, cancelCoverForLeave, coversDuring, ensureSessionRange, releaseCovers, type AwaySession } from "./cover";

export const DAY_PARTS = ["full", "am", "pm"] as const;
export type DayPart = (typeof DAY_PARTS)[number];
export const LEAVE_STATUSES = ["pending", "approved", "declined", "withdrawn", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
/** A decision stays on Today for this many days. */
export const NOTICE_DAYS = 7;

const uuid = z.string().uuid();
const isUuid = (v: unknown) => uuid.safeParse(v).success;
const isoDate = z.string().refine(isIsoDate, "v.date");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
/** Checkboxes arrive as "on"; code passes real booleans. */
const flag = z.preprocess((v) => v === true || v === "on" || v === "true" || v === "1", z.boolean());
/** Whole or half days, or null when left empty. */
const optDays = z.preprocess(
  (v) => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? null : Number(v)),
  z
    .number("leave.error.days")
    .min(0, "leave.error.days")
    .max(366, "leave.error.days")
    .refine((n) => Number.isInteger(n * 2), "leave.error.days")
    .nullable(),
);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

const num = (v: string | number | null) => (v === null ? null : Number(v));

// ───────────── Calendar arithmetic (pure) ─────────────

/** The leave year a date falls in, named by the calendar year in which it starts. */
export function leaveYearOf(date: string, startMonth: number): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= startMonth ? y : y - 1;
}

export function leaveYearRange(year: number, startMonth: number): { start: string; end: string } {
  const first = (y: number) => `${y}-${String(startMonth).padStart(2, "0")}-01`;
  return { start: first(year), end: addDays(first(year + 1), -1) };
}

/** Working days between two dates (inclusive), without holidays. A half day counts 0.5. */
export function workingDays(start: string, end: string, part: DayPart, working: readonly number[], holidays: ReadonlySet<string>): { date: string; portion: number }[] {
  const out: { date: string; portion: number }[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (working.includes(isoWeekday(d)) && !holidays.has(d)) out.push({ date: d, portion: part === "full" ? 1 : 0.5 });
  return out;
}

// ───────────── Access ─────────────

/** Changing the institution's own rules needs leave.manage for the whole institution. */
export function canEditLeaveRules(ctx: WorkspaceCtx): boolean {
  return can(ctx, "leave.manage") && campusScope(ctx, "leave.manage") === null;
}

function assertRules(ctx: WorkspaceCtx) {
  assertModule(ctx, "leave");
  if (!canEditLeaveRules(ctx)) throw forbidden();
}

/** Employees on the caller's campuses, or with no campus yet (the same rule as the staff directory). */
const inScopeSql = (person: string, param: string) =>
  `(${param}::uuid[] is null or exists (select 1 from employee_campuses ec where ec.person_id=${person} and ec.campus_id = any(${param})) or not exists (select 1 from employee_campuses ec where ec.person_id=${person}))`;

async function manages(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<boolean> {
  if (!can(ctx, "leave.manage")) return false;
  const scope = campusScope(ctx, "leave.manage");
  return !!(await one(tx, `select 1 from employee_profiles ep where ep.person_id=$1 and ${inScopeSql("ep.person_id", "$2")}`, [personId, scope]));
}

// ───────────── Settings and types ─────────────

async function startMonth(tx: Queryable): Promise<number> {
  return (await one<{ m: number }>(tx, "select leave_year_start_month as m from workforce_settings"))?.m ?? 1;
}

export async function getLeaveSettings(ctx: WorkspaceCtx): Promise<{ leaveYearStartMonth: number }> {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  return ctxTx(ctx, async (tx) => ({ leaveYearStartMonth: await startMonth(tx) }));
}

export async function saveLeaveSettings(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertRules(ctx);
  const d = parse(z.object({ leaveYearStartMonth: z.coerce.number().int().min(1).max(12) }), input);
  await ctxTx(ctx, async (tx) => {
    await tx.query(
      `insert into workforce_settings (institution_id, leave_year_start_month, updated_by) values ($1,$2,$3)
       on conflict (institution_id) do update set leave_year_start_month=excluded.leave_year_start_month, updated_by=excluded.updated_by, updated_at=now()`,
      [ctx.institution.id, d.leaveYearStartMonth, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "leave.settings_updated", "institution", ctx.institution.id, { fields: ["leave_year_start_month"] });
  });
}

export interface LeaveType {
  id: string;
  name: string;
  is_paid: boolean;
  /** Days per leave year; null = no limit set. */
  allowance_days: number | null;
  reason_required: boolean;
  archived: boolean;
}

async function typesIn(tx: Queryable, includeArchived: boolean): Promise<LeaveType[]> {
  const rows = await many<Omit<LeaveType, "allowance_days"> & { allowance_days: string | null }>(
    tx,
    `select id, name, is_paid, allowance_days, reason_required, archived_at is not null as archived
       from leave_types where $1::boolean or archived_at is null order by archived_at nulls first, name`,
    [includeArchived],
  );
  return rows.map((r) => ({ ...r, allowance_days: num(r.allowance_days) }));
}

export async function listLeaveTypes(ctx: WorkspaceCtx, opts: { includeArchived?: boolean } = {}): Promise<LeaveType[]> {
  assertModule(ctx, "leave");
  if (!ctx.isEmployee && !can(ctx, "leave.manage")) throw forbidden();
  return ctxTx(ctx, (tx) => typesIn(tx, !!opts.includeArchived && can(ctx, "leave.manage")));
}

const typeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "v.required")
    .max(80)
    .transform((v) => v.normalize("NFC")),
  isPaid: flag,
  allowanceDays: optDays,
  reasonRequired: flag,
});

export async function createLeaveType(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertRules(ctx);
  const d = parse(typeSchema, input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const r = await one<{ id: string }>(
        tx,
        "insert into leave_types (institution_id, name, is_paid, allowance_days, reason_required, created_by) values ($1,$2,$3,$4,$5,$6) returning id",
        [ctx.institution.id, d.name, d.isPaid, d.allowanceDays, d.reasonRequired, ctx.user.id],
      );
      await audit(tx, ctx.institution.id, "leave.type_created", "leave_type", r!.id, {});
      return r!;
    });
  } catch (e) {
    if (isUniqueViolation(e, "leave_types_name_uq")) throw invalid({ name: "leave.error.typeName" });
    throw e;
  }
}

export async function updateLeaveType(ctx: WorkspaceCtx, typeId: string, input: unknown): Promise<void> {
  assertRules(ctx);
  if (!isUuid(typeId)) throw notFound();
  const d = parse(typeSchema, input);
  try {
    await ctxTx(ctx, async (tx) => {
      const cur = await one<{ name: string; is_paid: boolean; allowance_days: string | null; reason_required: boolean }>(
        tx,
        "select name, is_paid, allowance_days, reason_required from leave_types where id=$1 and archived_at is null for update",
        [typeId],
      );
      if (!cur) throw notFound();
      // Approved leave must not turn from paid to unpaid (or back) after the fact.
      if (cur.is_paid !== d.isPaid && (await one(tx, "select 1 from leave_requests where leave_type_id=$1 and status in ('pending','approved') limit 1", [typeId])))
        throw conflict("leave.error.paidInUse");
      await tx.query("update leave_types set name=$2, is_paid=$3, allowance_days=$4, reason_required=$5 where id=$1", [typeId, d.name, d.isPaid, d.allowanceDays, d.reasonRequired]);
      const fields = [
        cur.name !== d.name && "name",
        cur.is_paid !== d.isPaid && "is_paid",
        num(cur.allowance_days) !== d.allowanceDays && "allowance_days",
        cur.reason_required !== d.reasonRequired && "reason_required",
      ].filter(Boolean);
      if (fields.length) await audit(tx, ctx.institution.id, "leave.type_updated", "leave_type", typeId, { fields });
    });
  } catch (e) {
    if (isUniqueViolation(e, "leave_types_name_uq")) throw invalid({ name: "leave.error.typeName" });
    throw e;
  }
}

/** Archived types keep their history but can't be requested. */
export async function setLeaveTypeArchived(ctx: WorkspaceCtx, typeId: string, archived: boolean): Promise<void> {
  assertRules(ctx);
  if (!isUuid(typeId)) throw notFound();
  try {
    await ctxTx(ctx, async (tx) => {
      const r = await tx.query(`update leave_types set archived_at=${archived ? "coalesce(archived_at, now())" : "null"} where id=$1 returning id`, [typeId]);
      if (!r.rows.length) throw notFound();
      await audit(tx, ctx.institution.id, archived ? "leave.type_archived" : "leave.type_restored", "leave_type", typeId, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "leave_types_name_uq")) throw conflict("leave.error.typeName");
    throw e;
  }
}

// ───────────── Balances ─────────────

export interface LeaveBalance {
  type_id: string;
  type_name: string;
  is_paid: boolean;
  archived: boolean;
  /** Days this person may take in the leave year; null = no limit set. */
  allowance: number | null;
  /** True when the allowance was set for this person rather than taken from the type. */
  personal: boolean;
  approved: number;
  pending: number;
  /** allowance − approved − pending; null when no limit is set. */
  remaining: number | null;
}
export interface LeaveYear {
  year: number;
  start: string;
  end: string;
}

const yearInfo = (year: number, month: number): LeaveYear => ({ year, ...leaveYearRange(year, month) });

/** Usage is counted from the frozen days themselves, so it stays right if the leave year is moved. */
async function balancesIn(tx: Queryable, personId: string, y: LeaveYear): Promise<LeaveBalance[]> {
  const rows = await many<{ type_id: string; type_name: string; is_paid: boolean; archived: boolean; type_days: string | null; own_days: string | null; approved: string; pending: string }>(
    tx,
    `select lt.id as type_id, lt.name as type_name, lt.is_paid, lt.archived_at is not null as archived, lt.allowance_days as type_days, la.days as own_days,
            coalesce(u.approved, 0) as approved, coalesce(u.pending, 0) as pending
       from leave_types lt
       left join leave_allowances la on la.leave_type_id=lt.id and la.person_id=$1 and la.leave_year=$2
       left join (select lr.leave_type_id, sum(d.portion) filter (where lr.status='approved') as approved, sum(d.portion) filter (where lr.status='pending') as pending
                    from leave_request_days d join leave_requests lr on lr.id=d.request_id
                   where d.person_id=$1 and d.date between $3 and $4 group by lr.leave_type_id) u on u.leave_type_id=lt.id
      where lt.archived_at is null or coalesce(u.approved, 0) + coalesce(u.pending, 0) > 0
      order by lt.archived_at nulls first, lt.name`,
    [personId, y.year, y.start, y.end],
  );
  return rows.map((r) => {
    const allowance = num(r.own_days ?? r.type_days);
    const approved = Number(r.approved);
    const pending = Number(r.pending);
    return {
      type_id: r.type_id,
      type_name: r.type_name,
      is_paid: r.is_paid,
      archived: r.archived,
      allowance,
      personal: r.own_days !== null,
      approved,
      pending,
      remaining: allowance === null ? null : allowance - approved - pending,
    };
  });
}

function pickYear(ctx: WorkspaceCtx, month: number, year?: number): LeaveYear {
  const cur = leaveYearOf(ctx.today, month);
  return yearInfo(year !== undefined && Number.isInteger(year) && Math.abs(year - cur) <= 10 ? year : cur, month);
}

export interface EmployeeOption {
  person_id: string;
  name: string;
  employee_number: string;
}

/** Current employees in scope that HR can record leave for (never themselves). */
export async function leaveEmployees(ctx: WorkspaceCtx): Promise<EmployeeOption[]> {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const scope = campusScope(ctx, "leave.manage");
  return ctxTx(ctx, (tx) =>
    many<EmployeeOption>(
      tx,
      `select ep.person_id, p.display_name as name, ep.employee_number from employee_profiles ep join people p on p.id=ep.person_id
        where (ep.status='active' or ep.end_date >= $2) and ep.person_id <> $3 and ${inScopeSql("ep.person_id", "$1")} order by p.display_name, ep.employee_number`,
      [scope, ctx.today, ctx.personId],
    ),
  );
}

export async function listBalances(ctx: WorkspaceCtx, f: { year?: number; q?: string; page?: number } = {}) {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const scope = campusScope(ctx, "leave.manage");
  const pageSize = 20;
  const page = Math.max(1, Math.trunc(f.page ?? 1) || 1);
  return ctxTx(ctx, async (tx) => {
    const month = await startMonth(tx);
    const year = pickYear(ctx, month, f.year);
    const from = `from employee_profiles ep join people p on p.id=ep.person_id
      where (ep.status='active' or ep.end_date >= $2) and ${inScopeSql("ep.person_id", "$1")}
        and ($3::text is null or lower(p.display_name) like $3 or lower(coalesce(p.local_name,'')) like $3 or lower(ep.employee_number) like $3)`;
    const params = [scope, year.start, f.q?.trim() ? likeTerm(f.q) : null];
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n ${from}`, params))!.n;
    const people = await many<EmployeeOption>(
      tx,
      `select ep.person_id, p.display_name as name, ep.employee_number ${from} order by p.display_name, ep.employee_number limit ${pageSize} offset ${(page - 1) * pageSize}`,
      params,
    );
    const rows: (EmployeeOption & { is_self: boolean; balances: LeaveBalance[] })[] = [];
    for (const p of people) rows.push({ ...p, is_self: p.person_id === ctx.personId, balances: await balancesIn(tx, p.person_id, year) });
    return { year, currentYear: leaveYearOf(ctx.today, month), rows, total, page, pageSize };
  });
}

const allowanceSchema = z.object({ personId: uuid, leaveTypeId: uuid, leaveYear: z.coerce.number().int().min(2000).max(2200), days: optDays });

/** Set one person's allowance for one leave year. An empty value goes back to the type's default. */
export async function setAllowance(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const d = parse(allowanceSchema, input);
  await ctxTx(ctx, async (tx) => {
    if (!(await manages(tx, ctx, d.personId))) throw notFound();
    if (d.personId === ctx.personId) throw forbidden("leave.error.ownAllowance");
    if (!(await one(tx, "select 1 from leave_types where id=$1", [d.leaveTypeId]))) throw notFound();
    await tx.query("select 1 from employee_profiles where person_id=$1 for update", [d.personId]);
    if (d.days === null) await tx.query("delete from leave_allowances where person_id=$1 and leave_type_id=$2 and leave_year=$3", [d.personId, d.leaveTypeId, d.leaveYear]);
    else
      await tx.query(
        `insert into leave_allowances (institution_id, person_id, leave_type_id, leave_year, days, updated_by) values ($1,$2,$3,$4,$5,$6)
         on conflict (institution_id, person_id, leave_type_id, leave_year) do update set days=excluded.days, updated_by=excluded.updated_by, updated_at=now()`,
        [ctx.institution.id, d.personId, d.leaveTypeId, d.leaveYear, d.days, ctx.user.id],
      );
    await audit(tx, ctx.institution.id, "leave.allowance_set", "person", d.personId, { leaveYear: d.leaveYear, status: d.days === null ? "default" : "personal" });
  });
}

// ───────────── Requesting leave ─────────────

const requestFields = {
  personId: z
    .union([z.literal(""), uuid])
    .optional()
    .transform((v) => v || null),
  leaveTypeId: z.string().uuid("v.required"),
  startDate: isoDate,
  endDate: isoDate,
  dayPart: z.enum(DAY_PARTS).default("full"),
};
const quoteSchema = z.object(requestFields);
const requestSchema = z.object({ ...requestFields, reason: optText(1000), requestKey: z.string().min(8).max(100) });
type QuoteInput = z.output<typeof quoteSchema>;

export interface LeaveQuote {
  days: number;
  year: LeaveYear;
  allowance: number | null;
  /** Before this request. */
  remaining: number | null;
  remainingAfter: number | null;
  reasonRequired: boolean;
  /** First rule this request breaks, as a field and message key. */
  problem: { field: string; key: string } | null;
}

/** Resolve whose leave this is, checking that the caller may ask for it. */
async function subjectOf(tx: Queryable, ctx: WorkspaceCtx, personId: string | null): Promise<{ personId: string; self: boolean }> {
  if (!personId || personId === ctx.personId) {
    if (!ctx.isEmployee) throw forbidden("leave.error.notEmployee");
    return { personId: ctx.personId, self: true };
  }
  assertCan(ctx, "leave.manage");
  if (!(await manages(tx, ctx, personId))) throw notFound();
  return { personId, self: false };
}

async function evaluate(tx: Queryable, ctx: WorkspaceCtx, who: { personId: string; self: boolean }, d: QuoteInput): Promise<{ quote: LeaveQuote; dates: { date: string; portion: number }[] }> {
  const month = await startMonth(tx);
  const year = yearInfo(leaveYearOf(d.startDate, month), month);
  const type = (await typesIn(tx, false)).find((t) => t.id === d.leaveTypeId);
  const stop = (field: string, key: string) => ({
    quote: { days: 0, year, allowance: null, remaining: null, remainingAfter: null, reasonRequired: !!type?.reason_required, problem: { field, key } },
    dates: [],
  });
  if (!type) return stop("leaveTypeId", "leave.error.type");
  if (d.endDate < d.startDate) return stop("endDate", "leave.error.dateOrder");
  if (d.dayPart !== "full" && d.startDate !== d.endDate) return stop("dayPart", "leave.error.halfDay");
  if (who.self && d.startDate < ctx.today) return stop("startDate", "leave.error.past");
  if (d.endDate > year.end) return stop("endDate", "leave.error.crossesYear");
  const ep = await one<{ end_date: string | null }>(tx, "select end_date from employee_profiles where person_id=$1", [who.personId]);
  if (!ep) throw notFound();
  if (ep.end_date && d.endDate > ep.end_date) return stop("endDate", "leave.error.employmentEnds");

  const holidays = await many<{ date: string }>(
    tx,
    "select distinct h.date from holidays h where h.date between $1 and $2 and (h.campus_id is null or h.campus_id in (select campus_id from employee_campuses where person_id=$3))",
    [d.startDate, d.endDate, who.personId],
  );
  const working = ctx.institution.working_days?.length ? ctx.institution.working_days : [1, 2, 3, 4, 5];
  const dates = workingDays(d.startDate, d.endDate, d.dayPart, working, new Set(holidays.map((h) => h.date)));
  const days = dates.reduce((n, x) => n + x.portion, 0);
  const b = (await balancesIn(tx, who.personId, year)).find((x) => x.type_id === d.leaveTypeId)!;
  const quote: LeaveQuote = {
    days,
    year,
    allowance: b.allowance,
    remaining: b.remaining,
    remainingAfter: b.remaining === null ? null : b.remaining - days,
    reasonRequired: type.reason_required,
    problem: null,
  };
  // A morning and an afternoon on the same day don't overlap.
  const overlap = await one(
    tx,
    `select 1 from leave_requests where person_id=$1 and status in ('pending','approved') and start_date <= $3 and end_date >= $2
        and not ($4::text <> 'full' and day_part <> 'full' and day_part <> $4::text) limit 1`,
    [who.personId, d.startDate, d.endDate, d.dayPart],
  );
  if (days === 0) quote.problem = { field: "startDate", key: "leave.error.noWorkingDays" };
  else if (overlap) quote.problem = { field: "startDate", key: "leave.error.overlap" };
  else if (quote.remainingAfter !== null && quote.remainingAfter < 0) quote.problem = { field: "leaveTypeId", key: "leave.error.overAllowance" };
  return { quote, dates };
}

/** Days and remaining allowance, shown before a request is sent. Writes nothing. */
export async function previewLeave(ctx: WorkspaceCtx, input: unknown): Promise<LeaveQuote> {
  assertModule(ctx, "leave");
  const d = parse(quoteSchema, input);
  return ctxTx(ctx, async (tx) => (await evaluate(tx, ctx, await subjectOf(tx, ctx, d.personId), d)).quote);
}

/** Send a request (or record one for an employee). A retry with the same requestKey changes nothing. */
export async function requestLeave(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; days: number; replayed: boolean }> {
  assertModule(ctx, "leave");
  const d = parse(requestSchema, input);
  return ctxTx(ctx, async (tx) => {
    const who = await subjectOf(tx, ctx, d.personId);
    // One request at a time per person, so two can't both fit into the same remaining days.
    await tx.query("select 1 from employee_profiles where person_id=$1 for update", [who.personId]);
    const prev = await one<{ id: string; person_id: string; leave_type_id: string; start_date: string; end_date: string; day_part: string; reason: string | null; submitted_by: string; days: string }>(
      tx,
      "select id, person_id, leave_type_id, start_date, end_date, day_part, reason, submitted_by, days from leave_requests where request_key=$1",
      [d.requestKey],
    );
    if (prev) {
      const same =
        prev.submitted_by === ctx.user.id &&
        prev.person_id === who.personId &&
        prev.leave_type_id === d.leaveTypeId &&
        prev.start_date === d.startDate &&
        prev.end_date === d.endDate &&
        prev.day_part === d.dayPart &&
        prev.reason === d.reason;
      if (!same) throw conflict("leave.error.keyReused");
      return { id: prev.id, days: Number(prev.days), replayed: true };
    }
    const { quote, dates } = await evaluate(tx, ctx, who, d);
    if (quote.problem) throw invalid({ [quote.problem.field]: quote.problem.key }, quote.problem.key);
    if (quote.reasonRequired && !d.reason) throw invalid({ reason: "leave.error.reasonRequired" });
    const r = await one<{ id: string }>(
      tx,
      `insert into leave_requests (institution_id, person_id, leave_type_id, start_date, end_date, day_part, leave_year, days, reason, submitted_by, request_key)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [ctx.institution.id, who.personId, d.leaveTypeId, d.startDate, d.endDate, d.dayPart, quote.year.year, quote.days, d.reason, ctx.user.id, d.requestKey],
    );
    await tx.query(
      `insert into leave_request_days (institution_id, request_id, person_id, date, portion)
       select $1::uuid, $2::uuid, $3::uuid, x.date, $5::numeric from unnest($4::date[]) as x(date)`,
      [ctx.institution.id, r!.id, who.personId, dates.map((x) => x.date), dates[0].portion],
    );
    await logStep(tx, ctx, r!.id, null, "pending", null, { recordedForEmployee: !who.self });
    return { id: r!.id, days: quote.days, replayed: false };
  });
}

/** History entry plus audit event. The note stays in the history; the audit log gets statuses only. */
async function logStep(tx: Queryable, ctx: WorkspaceCtx, requestId: string, from: LeaveStatus | null, to: LeaveStatus, note: string | null, extra: Record<string, unknown> = {}) {
  await tx.query("insert into leave_request_events (institution_id, request_id, from_status, to_status, note, by_user) values ($1,$2,$3,$4,$5,$6)", [ctx.institution.id, requestId, from, to, note, ctx.user.id]);
  await audit(tx, ctx.institution.id, `leave.${to === "pending" ? "requested" : to}`, "leave_request", requestId, { from, to, ...extra });
}

// ───────────── Decisions ─────────────

interface LockedRequest {
  id: string;
  person_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  days: string;
  status: LeaveStatus;
  version: number;
}

/** Lock the employee, then the request (the order every leave and cover change uses). */
async function lockRequest(tx: Queryable, requestId: string): Promise<LockedRequest> {
  const p = await one<{ person_id: string }>(tx, "select person_id from leave_requests where id=$1", [requestId]);
  if (!p) throw notFound();
  await tx.query("select 1 from employee_profiles where person_id=$1 for update", [p.person_id]);
  return (await one<LockedRequest>(tx, "select id, person_id, leave_type_id, start_date, end_date, days, status, version from leave_requests where id=$1 for update", [requestId]))!;
}

/** The request must still be as the caller saw it. */
function assertCurrent(r: LockedRequest, version: number, status: LeaveStatus) {
  if (r.version !== version || r.status !== status) throw new AppError("conflict", "leave.error.changed", undefined, { status: r.status, version: r.version });
}

async function lockForManager(tx: Queryable, ctx: WorkspaceCtx, requestId: string): Promise<LockedRequest> {
  const r = await lockRequest(tx, requestId);
  if (!(await manages(tx, ctx, r.person_id))) throw notFound();
  if (r.person_id === ctx.personId) throw forbidden("leave.error.ownRequest");
  return r;
}

const version = z.coerce.number().int().min(1);
const decideSchema = z
  .object({ requestId: uuid, version, decision: z.enum(["approve", "decline"]), note: optText(500) })
  .refine((d) => d.decision === "approve" || !!d.note, { path: ["note"], message: "leave.error.noteRequired" });

/** Approve or decline. Approving with uncovered classes is allowed; the count is returned and stays visible. */
export async function decideLeave(ctx: WorkspaceCtx, input: unknown): Promise<{ status: LeaveStatus; uncovered: number; releasedCovers: number }> {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const d = parse(decideSchema, input);
  return ctxTx(ctx, async (tx) => {
    const r = await lockForManager(tx, ctx, d.requestId);
    assertCurrent(r, d.version, "pending");
    const to: LeaveStatus = d.decision === "approve" ? "approved" : "declined";
    if (to === "approved") {
      // The allowance may have been lowered since the request was sent.
      const month = await startMonth(tx);
      const b = (await balancesIn(tx, r.person_id, yearInfo(leaveYearOf(r.start_date, month), month))).find((x) => x.type_id === r.leave_type_id);
      if (b && b.allowance !== null && b.approved + Number(r.days) > b.allowance) throw conflict("leave.error.overAllowanceNow");
    }
    await tx.query("update leave_requests set status=$2, decided_by=$3, decided_at=now(), decision_note=$4, version=version+1 where id=$1", [r.id, to, ctx.user.id, d.note]);
    await logStep(tx, ctx, r.id, "pending", to, d.note);
    if (to === "declined") return { status: to, uncovered: 0, releasedCovers: 0 };
    const releasedCovers = await releaseCovers(tx, ctx, r.id);
    return { status: to, uncovered: (await sessionsFor(tx, ctx, r)).filter((s) => s.needs_cover).length, releasedCovers };
  });
}

/** The requester changes their mind while nobody has decided yet. */
export async function withdrawLeave(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "leave");
  const d = parse(z.object({ requestId: uuid, version }), input);
  await ctxTx(ctx, async (tx) => {
    const r = await lockRequest(tx, d.requestId);
    if (r.person_id !== ctx.personId || !ctx.isEmployee) throw (await manages(tx, ctx, r.person_id)) ? forbidden("leave.error.withdrawOwn") : notFound();
    assertCurrent(r, d.version, "pending");
    await tx.query("update leave_requests set status='withdrawn', version=version+1 where id=$1", [r.id]);
    await logStep(tx, ctx, r.id, "pending", "withdrawn", null);
  });
}

/** Cancel approved leave with a reason. Its cover for today and later ends too. */
export async function cancelLeave(ctx: WorkspaceCtx, input: unknown): Promise<{ cancelledCovers: number }> {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const d = parse(z.object({ requestId: uuid, version, reason: z.string().trim().min(3, "leave.error.cancelReason").max(500) }), input);
  return ctxTx(ctx, async (tx) => {
    const r = await lockForManager(tx, ctx, d.requestId);
    assertCurrent(r, d.version, "approved");
    await tx.query("update leave_requests set status='cancelled', version=version+1 where id=$1", [r.id]);
    const cancelledCovers = await cancelCoverForLeave(tx, ctx, r.id);
    await logStep(tx, ctx, r.id, "approved", "cancelled", d.reason.normalize("NFC"), { cancelledCovers });
    return { cancelledCovers };
  });
}

// ───────────── Reading requests ─────────────

async function sessionsFor(tx: Queryable, ctx: WorkspaceCtx, r: { id: string; start_date: string; end_date: string }): Promise<AwaySession[]> {
  await ensureSessionRange(tx, ctx.institution.id, r.start_date, r.end_date);
  return awaySessions(tx, ctx.today, "lr.id=$2", [r.id]);
}

export interface LeaveRow {
  id: string;
  person_id: string;
  person_name: string;
  employee_number: string;
  type_name: string;
  is_paid: boolean;
  start_date: string;
  end_date: string;
  day_part: DayPart;
  days: number;
  status: LeaveStatus;
  created_at: Date;
  /** Upcoming classes without a substitute (approved leave only). */
  uncovered: number;
}
type RawRow = Omit<LeaveRow, "days" | "uncovered"> & { days: string };

const ROW_SQL = `select lr.id, lr.person_id, p.display_name as person_name, ep.employee_number, lt.name as type_name, lt.is_paid, lr.start_date, lr.end_date, lr.day_part, lr.days, lr.status, lr.created_at
  from leave_requests lr join people p on p.id=lr.person_id join employee_profiles ep on ep.person_id=lr.person_id join leave_types lt on lt.id=lr.leave_type_id`;

async function withUncovered(tx: Queryable, ctx: WorkspaceCtx, rows: RawRow[]): Promise<LeaveRow[]> {
  const open = rows.filter((r) => r.status === "approved" && r.end_date >= ctx.today).map((r) => r.id);
  const counts = new Map<string, number>();
  if (open.length)
    for (const s of await awaySessions(tx, ctx.today, "lr.id = any($2::uuid[]) and cs.date >= $1", [open])) if (s.needs_cover) counts.set(s.leave_request_id, (counts.get(s.leave_request_id) ?? 0) + 1);
  return rows.map((r) => ({ ...r, days: Number(r.days), uncovered: counts.get(r.id) ?? 0 }));
}

export interface MyLeave {
  year: LeaveYear;
  currentYear: number;
  balances: LeaveBalance[];
  requests: LeaveRow[];
  types: LeaveType[];
}

/** The caller's own balances and requests. */
export async function myLeave(ctx: WorkspaceCtx, f: { year?: number } = {}): Promise<MyLeave> {
  assertModule(ctx, "leave");
  if (!ctx.isEmployee) throw forbidden("leave.error.notEmployee");
  return ctxTx(ctx, async (tx) => {
    const month = await startMonth(tx);
    const year = pickYear(ctx, month, f.year);
    const rows = await many<RawRow>(tx, `${ROW_SQL} where lr.person_id=$1 order by lr.start_date desc, lr.created_at desc limit 200`, [ctx.personId]);
    return {
      year,
      currentYear: leaveYearOf(ctx.today, month),
      balances: await balancesIn(tx, ctx.personId, year),
      requests: await withUncovered(tx, ctx, rows),
      types: await typesIn(tx, false),
    };
  });
}

export async function listLeaveRequests(ctx: WorkspaceCtx, f: { status?: string; q?: string; typeId?: string; from?: string; to?: string; page?: number } = {}) {
  assertModule(ctx, "leave");
  assertCan(ctx, "leave.manage");
  const scope = campusScope(ctx, "leave.manage");
  const pageSize = 25;
  const page = Math.max(1, Math.trunc(f.page ?? 1) || 1);
  const status = (LEAVE_STATUSES as readonly string[]).includes(f.status ?? "") ? f.status : null;
  const params = [scope, status, f.q?.trim() ? likeTerm(f.q) : null, isUuid(f.typeId) ? f.typeId : null, isIsoDate(f.from) ? f.from : null, isIsoDate(f.to) ? f.to : null];
  const where = `${inScopeSql("lr.person_id", "$1")} and ($2::text is null or lr.status=$2)
    and ($3::text is null or lower(p.display_name) like $3 or lower(coalesce(p.local_name,'')) like $3 or lower(ep.employee_number) like $3)
    and ($4::uuid is null or lr.leave_type_id=$4) and ($5::date is null or lr.end_date >= $5) and ($6::date is null or lr.start_date <= $6)`;
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from (${ROW_SQL} where ${where}) x`, params))!.n;
    // Waiting requests: the soonest first. Everything else: the newest first.
    const order = status === "pending" ? "lr.start_date, lr.created_at" : "lr.start_date desc, lr.created_at desc";
    const rows = await many<RawRow>(tx, `${ROW_SQL} where ${where} order by ${order} limit ${pageSize} offset ${(page - 1) * pageSize}`, params);
    const pending = (await one<{ n: number }>(tx, `select count(*)::int as n from leave_requests lr where lr.status='pending' and ${inScopeSql("lr.person_id", "$1")}`, [scope]))!.n;
    return { rows: await withUncovered(tx, ctx, rows), total, page, pageSize, pending };
  });
}

export interface LeaveDetail extends LeaveRow {
  reason: string | null;
  version: number;
  submitted_by_name: string;
  /** Entered by someone else on the employee's behalf. */
  recorded: boolean;
  events: { id: string; from_status: LeaveStatus | null; to_status: LeaveStatus; note: string | null; by_name: string; created_at: Date }[];
  /** Classes of this person in those dates (waiting or approved requests). */
  sessions: AwaySession[];
  /** Classes this person agreed to cover for someone else in those dates (managers only). */
  covering: { section_name: string; date: string; start_time: string; end_time: string }[];
  balance: LeaveBalance | null;
  is_own: boolean;
  can: { decide: boolean; withdraw: boolean; cancel: boolean };
}

/** One request: for the person themselves or leave.manage in scope. Everyone else gets "not found". */
export async function getLeaveRequest(ctx: WorkspaceCtx, requestId: string): Promise<LeaveDetail> {
  assertModule(ctx, "leave");
  if (!isUuid(requestId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await one<RawRow & { leave_type_id: string; reason: string | null; version: number; submitted_by_name: string; recorded: boolean }>(
      tx,
      `select x.*, lr.leave_type_id, lr.reason, lr.version, u.display_name as submitted_by_name,
              not exists (select 1 from memberships m where m.user_id=lr.submitted_by and m.person_id=lr.person_id) as recorded
         from (${ROW_SQL} where lr.id=$1) x join leave_requests lr on lr.id=x.id join users u on u.id=lr.submitted_by`,
      [requestId],
    );
    if (!r) throw notFound();
    const isOwn = r.person_id === ctx.personId;
    const own = isOwn && ctx.isEmployee;
    const manager = await manages(tx, ctx, r.person_id);
    if (!own && !manager) throw notFound();
    const events = await many<LeaveDetail["events"][number]>(
      tx,
      "select e.id, e.from_status, e.to_status, e.note, u.display_name as by_name, e.created_at from leave_request_events e join users u on u.id=e.by_user where e.request_id=$1 order by e.created_at",
      [r.id],
    );
    const live = r.status === "pending" || r.status === "approved";
    const sessions = live ? await sessionsFor(tx, ctx, r) : [];
    const covering = live && manager ? await coversDuring(tx, ctx, r.id) : [];
    const month = await startMonth(tx);
    const { leave_type_id, ...row } = r;
    const balance = (await balancesIn(tx, r.person_id, yearInfo(leaveYearOf(r.start_date, month), month))).find((b) => b.type_id === leave_type_id) ?? null;
    return {
      ...row,
      days: Number(r.days),
      uncovered: r.status === "approved" ? sessions.filter((s) => s.needs_cover).length : 0,
      events,
      sessions,
      covering,
      balance,
      is_own: isOwn,
      can: { decide: manager && !isOwn && r.status === "pending", withdraw: own && r.status === "pending", cancel: manager && !isOwn && r.status === "approved" },
    };
  });
}

export interface LeaveNotice {
  id: string;
  status: "approved" | "declined" | "cancelled";
  start_date: string;
  end_date: string;
  at: Date;
}

/** Recent decisions on the caller's own leave, for Today. Empty when the module is off. */
export async function leaveNotices(ctx: WorkspaceCtx): Promise<LeaveNotice[]> {
  if (!moduleEnabled(ctx, "leave") || !ctx.isEmployee) return [];
  return ctxTx(ctx, (tx) =>
    many<LeaveNotice>(
      tx,
      `select lr.id, lr.status, lr.start_date, lr.end_date, e.created_at as at
         from leave_requests lr join leave_request_events e on e.request_id=lr.id and e.to_status=lr.status
        where lr.person_id=$1 and lr.status in ('approved','declined','cancelled') and e.created_at > now() - interval '${NOTICE_DAYS} days'
        order by e.created_at desc limit 5`,
      [ctx.personId],
    ),
  );
}
