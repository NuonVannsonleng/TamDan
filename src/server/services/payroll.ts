// Payroll export (phase 3). Prepares figures for a payroll provider or accountant from signed
// contracts, components the institution defined itself, and days on record. It holds no tax rule,
// statutory rate or pay formula, never prorates, and never pays anyone: where a judgement is needed
// (someone started mid-period, unpaid leave, two contracts) it raises a flag for a person to decide.
// Runs show everyone's pay, so they need payroll.manage for the whole institution, not one campus.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { isCurrency, minorToDecimal, mulDiv, parseMoney, parsePercentBp, percentOf, sumMinor } from "@/lib/money";
import { addDays, daysBetween } from "@/lib/dates";
import { audit } from "./audit";
import { csvWithMeta, employedSql, realDate, type StaffStatus } from "./staff-attendance";
import { MAX_PAY_MINOR, type PayBasis } from "./contracts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Percentages of base pay may exceed 100% (the column allows up to 1000%). */
export const MAX_PERCENT_BP = 100_000;
const MAX_PERIOD_DAYS = 366;

export function assertPayroll(ctx: WorkspaceCtx) {
  assertModule(ctx, "payroll");
  assertCan(ctx, "payroll.manage");
  if (campusScope(ctx, "payroll.manage") !== null) throw forbidden("workforce.payroll.error.scope");
}

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const blankNull = (v: string | null | undefined) => v || null;
const optDate = z.union([z.literal(""), z.string().refine(realDate, "v.date")]).nullish().transform(blankNull);
const reqDate = z.string().min(1, "v.required").refine(realDate, "v.date");
const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "v.required")
    .max(max)
    .transform((v) => v.normalize("NFC"));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v.normalize("NFC") : null));
const requestKey = z
  .string()
  .regex(UUID, "v.invalid")
  .transform((v) => v.toLowerCase());

// ───────────── Arithmetic ─────────────

/** "12.5" → 1250 hundredths of a day or hour. Null when it isn't a plain number with at most two decimals. */
export function parseUnits(input: string): number | null {
  const s = input.trim().replace(/[\u17e0-\u17e9]/g, (c) => String(c.charCodeAt(0) - 0x17e0));
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
}
/** 1250 → "12.50" */
export const unitsText = (hundredths: number) => `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;

export interface PayItem {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amountMinor: number;
  source: "component" | "manual";
  /** Set when the amount is a percentage of base pay. */
  percentBp?: number | null;
  /** Why a manual item was added. */
  reason?: string | null;
  /** A removed manual item stays on the line with its reason and no longer counts. */
  removedReason?: string | null;
}

export interface LineAmounts {
  baseMinor: number;
  items: PayItem[];
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
}

/** Work out one line with integers only. Units are hundredths of a day or hour; null = not entered. */
export function computeLine(basis: Exclude<PayBasis, "none">, rateMinor: number, units: number | null, items: PayItem[]): LineAmounts {
  const baseMinor = basis === "monthly" ? rateMinor : units === null ? 0 : mulDiv(rateMinor, units, 100);
  const out = items.map((i) => (i.percentBp === null || i.percentBp === undefined ? i : { ...i, amountMinor: percentOf(baseMinor, i.percentBp) }));
  const counted = out.filter((i) => !i.removedReason);
  const grossMinor = sumMinor([baseMinor, ...counted.filter((i) => i.kind === "earning").map((i) => i.amountMinor)]);
  const deductionsMinor = sumMinor(counted.filter((i) => i.kind === "deduction").map((i) => i.amountMinor));
  return { baseMinor, items: out, grossMinor, deductionsMinor, netMinor: sumMinor([grossMinor, -deductionsMinor]) };
}

// ───────────── Components ─────────────

export interface PayComponent {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  method: "fixed" | "percent";
  amount_minor: number | null;
  currency: string | null;
  percent_bp: number | null;
  archived_at: Date | null;
  assigned: number;
}
export interface ComponentAssignment {
  id: string;
  person_id: string;
  employee_number: string;
  display_name: string;
  component_id: string;
  component_name: string;
  kind: "earning" | "deduction";
  method: "fixed" | "percent";
  currency: string | null;
  amount_minor: number | null;
  percent_bp: number | null;
  overridden: boolean;
  start_date: string;
  end_date: string | null;
}

export async function listComponents(ctx: WorkspaceCtx) {
  assertPayroll(ctx);
  return ctxTx(ctx, async (tx) => {
    const components = await many<PayComponent>(
      tx,
      `select pc.id, pc.name, pc.kind, pc.method, pc.amount_minor, pc.currency, pc.percent_bp, pc.archived_at,
              (select count(*)::int from employee_pay_components e where e.component_id=pc.id and (e.end_date is null or e.end_date >= $1)) as assigned
         from pay_components pc order by pc.archived_at nulls first, pc.kind desc, pc.name`,
      [ctx.today],
    );
    const assignments = await many<ComponentAssignment>(
      tx,
      `select e.id, e.person_id, ep.employee_number, p.display_name, e.component_id, pc.name as component_name, pc.kind, pc.method, pc.currency,
              coalesce(e.amount_minor, pc.amount_minor) as amount_minor, coalesce(e.percent_bp, pc.percent_bp) as percent_bp,
              (e.amount_minor is not null or e.percent_bp is not null) as overridden, e.start_date, e.end_date
         from employee_pay_components e join pay_components pc on pc.id=e.component_id
         join employee_profiles ep on ep.person_id=e.person_id join people p on p.id=e.person_id
        order by (e.end_date is not null and e.end_date < $1), p.display_name, pc.name, e.start_date`,
      [ctx.today],
    );
    const employees = await many<{ person_id: string; employee_number: string; display_name: string }>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name from employee_profiles ep join people p on p.id=ep.person_id
        where (ep.end_date >= $1 or (ep.end_date is null and ep.status='active')) and ep.person_id <> $2 order by p.display_name, ep.employee_number`,
      [ctx.today, ctx.personId],
    );
    return { components, assignments, employees };
  });
}

function amountOrThrow(text: string | null | undefined, currency: string): number {
  if (!text?.trim()) throw invalid({ amount: "v.required" });
  const n = parseMoney(text, currency);
  if (n === null || n > MAX_PAY_MINOR) throw invalid({ amount: "workforce.error.amount" });
  return n;
}
function percentOrThrow(text: string | null | undefined): number {
  if (!text?.trim()) throw invalid({ percent: "v.required" });
  const bp = parsePercentBp(text, MAX_PERCENT_BP);
  if (bp === null) throw invalid({ percent: "workforce.error.percent" });
  return bp;
}
async function uniqueComponent<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e, "pay_components_name_uq")) throw invalid({ name: "workforce.payroll.error.componentName" });
    if (isUniqueViolation(e)) throw conflict("workforce.error.requestReused");
    throw e;
  }
}

export async function createComponent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertPayroll(ctx);
  const d = parse(
    z.object({
      requestKey,
      name: name(80),
      kind: z.enum(["earning", "deduction"]),
      method: z.enum(["fixed", "percent"]),
      amount: z.string().nullish(),
      currency: z.string().trim().toUpperCase().nullish(),
      percent: z.string().nullish(),
    }),
    input,
  );
  const fixed = d.method === "fixed";
  if (fixed && !isCurrency(d.currency ?? "")) throw invalid({ currency: "v.currency" });
  const amount = fixed ? amountOrThrow(d.amount, d.currency!) : null;
  const bp = fixed ? null : percentOrThrow(d.percent);
  return uniqueComponent(() =>
    ctxTx(ctx, async (tx) => {
      const prev = await one<PayComponent>(tx, "select name, kind, method, amount_minor, percent_bp from pay_components where id=$1", [d.requestKey]);
      if (prev) {
        if (prev.name === d.name && prev.kind === d.kind && prev.method === d.method && prev.amount_minor === amount && prev.percent_bp === bp) return { id: d.requestKey };
        throw conflict("workforce.error.requestReused");
      }
      await tx.query(
        "insert into pay_components (id, institution_id, name, kind, method, amount_minor, currency, percent_bp, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [d.requestKey, ctx.institution.id, d.name, d.kind, d.method, amount, fixed ? d.currency : null, bp, ctx.user.id],
      );
      await audit(tx, ctx.institution.id, "pay_component.created", "pay_component", d.requestKey, { kind: d.kind, method: d.method });
      return { id: d.requestKey };
    }),
  );
}

/** Rename a component or change its value. Runs that were already generated keep their figures. */
export async function updateComponent(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(z.object({ name: name(80), amount: z.string().nullish(), percent: z.string().nullish() }), input);
  await uniqueComponent(() =>
    ctxTx(ctx, async (tx) => {
      const c = UUID.test(id) ? await one<PayComponent>(tx, "select id, method, currency, archived_at from pay_components where id=$1 for update", [id]) : null;
      if (!c) throw notFound();
      if (c.archived_at) throw conflict("workforce.payroll.error.componentArchived");
      const fixed = c.method === "fixed";
      await tx.query("update pay_components set name=$2, amount_minor=$3, percent_bp=$4 where id=$1", [
        id,
        d.name,
        fixed ? amountOrThrow(d.amount, c.currency!) : null,
        fixed ? null : percentOrThrow(d.percent),
      ]);
      await audit(tx, ctx.institution.id, "pay_component.updated", "pay_component", id, {});
    }),
  );
}

/** An archived component is no longer added when a run is generated. */
export async function archiveComponent(ctx: WorkspaceCtx, id: string): Promise<void> {
  assertPayroll(ctx);
  await ctxTx(ctx, async (tx) => {
    const c = UUID.test(id) ? await one<{ archived_at: Date | null }>(tx, "select archived_at from pay_components where id=$1 for update", [id]) : null;
    if (!c) throw notFound();
    if (c.archived_at) return;
    await tx.query("update pay_components set archived_at=now() where id=$1", [id]);
    await audit(tx, ctx.institution.id, "pay_component.archived", "pay_component", id, {});
  });
}

export async function assignComponent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertPayroll(ctx);
  const d = parse(
    z.object({
      requestKey,
      componentId: z.string().regex(UUID, "v.required"),
      personId: z.string().regex(UUID, "v.required"),
      amount: z.string().nullish(),
      percent: z.string().nullish(),
      startDate: reqDate,
      endDate: optDate,
    }),
    input,
  );
  if (d.endDate && d.endDate < d.startDate) throw invalid({ endDate: "v.dateOrder" });
  return uniqueComponent(() =>
    ctxTx(ctx, async (tx) => {
      const c = await one<PayComponent>(tx, "select id, method, currency, archived_at from pay_components where id=$1", [d.componentId]);
      // The lock keeps two assignments of the same component from overlapping.
      const person = await one(tx, "select 1 from employee_profiles where person_id=$1 for update", [d.personId]);
      if (!c || !person) throw notFound();
      if (d.personId === ctx.personId) throw forbidden("workforce.payroll.error.ownComponent");
      const amount = c.method === "fixed" && d.amount?.trim() ? amountOrThrow(d.amount, c.currency!) : null;
      const bp = c.method === "percent" && d.percent?.trim() ? percentOrThrow(d.percent) : null;
      const prev = await one<{ person_id: string; component_id: string; amount_minor: number | null; percent_bp: number | null; start_date: string }>(
        tx,
        "select person_id, component_id, amount_minor, percent_bp, start_date from employee_pay_components where id=$1",
        [d.requestKey],
      );
      if (prev) {
        if (prev.person_id === d.personId && prev.component_id === d.componentId && prev.amount_minor === amount && prev.percent_bp === bp && prev.start_date === d.startDate)
          return { id: d.requestKey };
        throw conflict("workforce.error.requestReused");
      }
      if (c.archived_at) throw conflict("workforce.payroll.error.componentArchived");
      const clash = await one(
        tx,
        `select 1 from employee_pay_components where person_id=$1 and component_id=$2 and end_date is distinct from start_date - 1
            and start_date <= coalesce($4::date, 'infinity'::date) and coalesce(end_date, 'infinity'::date) >= $3::date`,
        [d.personId, d.componentId, d.startDate, d.endDate],
      );
      if (clash) throw conflict("workforce.payroll.error.alreadyAssigned");
      await tx.query(
        "insert into employee_pay_components (id, institution_id, person_id, component_id, amount_minor, percent_bp, start_date, end_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [d.requestKey, ctx.institution.id, d.personId, d.componentId, amount, bp, d.startDate, d.endDate, ctx.user.id],
      );
      await audit(tx, ctx.institution.id, "pay_component.assigned", "person", d.personId, { componentId: d.componentId, assignmentId: d.requestKey });
      return { id: d.requestKey };
    }),
  );
}

/** Last day an assigned component applies. The day before its start means it never applied. */
export async function endAssignment(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const { endDate } = parse(z.object({ endDate: reqDate }), input);
  await ctxTx(ctx, async (tx) => {
    const a = UUID.test(id)
      ? await one<{ person_id: string; start_date: string; end_date: string | null }>(tx, "select person_id, start_date, end_date from employee_pay_components where id=$1 for update", [id])
      : null;
    if (!a) throw notFound();
    if (a.person_id === ctx.personId) throw forbidden("workforce.payroll.error.ownComponent");
    if (a.end_date === endDate) return;
    if (endDate < addDays(a.start_date, -1)) throw invalid({ endDate: "v.dateOrder" });
    if (a.end_date !== null && endDate > a.end_date) throw invalid({ endDate: "workforce.payroll.error.endLater" });
    await tx.query("update employee_pay_components set end_date=$2 where id=$1", [id, endDate]);
    await audit(tx, ctx.institution.id, "pay_component.assignment_ended", "person", a.person_id, { assignmentId: id, endDate });
  });
}

// ───────────── Runs: records ─────────────

export type RunStatus = "draft" | "in_review" | "approved" | "cancelled";
export interface PayrollRun {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  pay_date: string | null;
  currency: string;
  status: RunStatus;
  prepared_by: string;
  prepared_name: string | null;
  submitted_by: string | null;
  submitted_name: string | null;
  submitted_at: Date | null;
  approved_by: string | null;
  approved_name: string | null;
  approved_at: Date | null;
  review_note: string | null;
  last_exported_at: Date | null;
  version: number;
  created_at: Date;
}
const RUN_SELECT = `
  select r.id, r.name, r.period_start, r.period_end, r.pay_date, r.currency, r.status, r.prepared_by, u1.display_name as prepared_name, r.submitted_by,
         u2.display_name as submitted_name, r.submitted_at, r.approved_by, u3.display_name as approved_name, r.approved_at, r.review_note, r.last_exported_at, r.version, r.created_at`;
const RUN_FROM = `
    from payroll_runs r left join users u1 on u1.id=r.prepared_by left join users u2 on u2.id=r.submitted_by left join users u3 on u3.id=r.approved_by`;

export interface PayrollLine {
  id: string;
  run_id: string;
  person_id: string;
  contract_id: string;
  contract_reference: string;
  employee_number: string;
  display_name: string;
  pay_basis: Exclude<PayBasis, "none">;
  rate_minor: number;
  units: string | null;
  base_minor: number;
  days_present: string;
  days_absent: string;
  paid_leave_days: string;
  unpaid_leave_days: string;
  items: PayItem[];
  gross_minor: number;
  deductions_minor: number;
  net_minor: number;
  note: string | null;
  /** Changes whenever the line's units, items, note or terms change; sent back with every edit. */
  rev: string;
}
const LINE_SELECT = `
  select l.id, l.run_id, l.person_id, l.contract_id, c.reference as contract_reference, l.employee_number, l.display_name, l.pay_basis, l.rate_minor, l.units, l.base_minor,
         l.days_present, l.days_absent, l.paid_leave_days, l.unpaid_leave_days, l.items, l.gross_minor, l.deductions_minor, l.net_minor, l.note,
         md5(concat_ws('|', l.contract_id::text, l.rate_minor::text, coalesce(l.units::text, '-'), l.items::text, coalesce(l.note, ''))) as rev
    from payroll_lines l join employment_contracts c on c.id=l.contract_id`;

export type LineFlag =
  | "negative_net"
  | "units_missing"
  | "starts_inside"
  | "ends_inside"
  | "changed_inside"
  | "employment_ended"
  | "unpaid_leave"
  | "absences"
  | "component_currency"
  | "component_partial"
  | "outdated"
  | "own_line";
export type LeftOutReason = "no_contract" | "other_currency" | "unpaid" | "not_included";
export interface LeftOut {
  person_id: string;
  employee_number: string;
  display_name: string;
  reason: LeftOutReason;
}

// ───────────── Runs: source figures ─────────────

interface SourceContract {
  id: string;
  person_id: string;
  pay_basis: PayBasis;
  pay_amount_minor: number | null;
  currency: string;
  start_date: string;
  end_date: string | null;
  employee_number: string;
  display_name: string;
  employment_end: string | null;
}
interface SourceComponent {
  id: string;
  person_id: string;
  name: string;
  kind: "earning" | "deduction";
  method: "fixed" | "percent";
  amount_minor: number | null;
  currency: string | null;
  percent_bp: number | null;
  start_date: string;
  end_date: string | null;
}
type Period = Pick<PayrollRun, "period_start" | "period_end" | "currency">;

const group = <T extends { person_id: string }>(rows: T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.person_id, [...(m.get(r.person_id) ?? []), r]);
  return m;
};

/** Signed contracts overlapping the period, newest first per person. */
async function periodContracts(tx: Queryable, run: Period, personId: string | null = null) {
  return group(
    await many<SourceContract>(
      tx,
      `select c.id, c.person_id, c.pay_basis, c.pay_amount_minor, c.currency, c.start_date, c.end_date, ep.employee_number, p.display_name, ep.end_date as employment_end
         from employment_contracts c join employee_profiles ep on ep.person_id=c.person_id join people p on p.id=c.person_id
        where c.status='signed' and c.start_date <= $2 and (c.end_date is null or c.end_date >= $1) and ($3::uuid is null or c.person_id=$3)
        order by p.display_name, c.person_id, c.start_date desc`,
      [run.period_start, run.period_end, personId],
    ),
  );
}
const eligible = (list: SourceContract[] | undefined, currency: string) => (list ?? []).find((c) => c.currency === currency && c.pay_basis !== "none");

/** Assigned, unarchived components overlapping the period, in any currency. */
async function periodComponents(tx: Queryable, run: Period, personId: string | null = null) {
  return group(
    await many<SourceComponent>(
      tx,
      `select e.id, e.person_id, pc.name, pc.kind, pc.method, coalesce(e.amount_minor, pc.amount_minor) as amount_minor, pc.currency,
              coalesce(e.percent_bp, pc.percent_bp) as percent_bp, e.start_date, e.end_date
         from employee_pay_components e join pay_components pc on pc.id=e.component_id
        where pc.archived_at is null and e.start_date <= $2 and (e.end_date is null or e.end_date >= greatest($1::date, e.start_date))
          and ($3::uuid is null or e.person_id=$3)
        order by pc.kind desc, pc.name, e.start_date`,
      [run.period_start, run.period_end, personId],
    ),
  );
}

/** Recorded days in tenths, so halves add up exactly. */
interface Days {
  present: number;
  absent: number;
  paidLeave: number;
  unpaidLeave: number;
  /** Hundredths of a day worked under the chosen contract; null when nothing is recorded in TamDan. */
  worked: (from: string, to: string | null) => number | null;
}
interface AttendanceDay {
  person_id: string;
  date: string;
  status: StaffStatus;
}
interface LeaveDays {
  person_id: string;
  is_paid: boolean;
  tenths: number;
}
const WORTH: Record<StaffStatus, number> = { present: 10, late: 10, half_day: 5, absent: 0, on_leave: 0 };
const total = (l: number[]) => l.reduce((a, b) => a + b, 0);

async function periodDays(tx: Queryable, ctx: WorkspaceCtx, run: Period, personId: string | null = null): Promise<(personId: string) => Days> {
  const params = [run.period_start, run.period_end, personId];
  const att = group(
    moduleEnabled(ctx, "staffAttendance")
      ? await many<AttendanceDay>(tx, "select person_id, date, status from staff_attendance where date between $1 and $2 and ($3::uuid is null or person_id=$3)", params)
      : [],
  );
  const leave = group(
    moduleEnabled(ctx, "leave")
      ? await many<LeaveDays>(
          tx,
          `select d.person_id, t.is_paid, (sum(d.portion) * 10)::int as tenths
             from leave_request_days d join leave_requests r on r.id=d.request_id join leave_types t on t.id=r.leave_type_id
            where r.status='approved' and d.date between $1 and $2 and ($3::uuid is null or d.person_id=$3) group by d.person_id, t.is_paid`,
          params,
        )
      : [],
  );
  return (pid) => {
    const mine = att.get(pid) ?? [];
    const lv = leave.get(pid) ?? [];
    return {
      present: total(mine.map((m) => WORTH[m.status])),
      absent: 10 * mine.filter((m) => m.status === "absent").length,
      paidLeave: total(lv.filter((l) => l.is_paid).map((l) => l.tenths)),
      unpaidLeave: total(lv.filter((l) => !l.is_paid).map((l) => l.tenths)),
      worked: (from, to) => {
        const inside = mine.filter((m) => m.date >= from && (to === null || m.date <= to));
        // Nothing recorded isn't the same as nothing worked: leave it for a person to enter.
        return inside.length ? 10 * total(inside.map((m) => WORTH[m.status])) : null;
      },
    };
  };
}
const tenthsText = (n: number) => `${Math.floor(n / 10)}.${n % 10}`;

const componentItems = (list: SourceComponent[] | undefined, currency: string): PayItem[] =>
  (list ?? [])
    .filter((c) => c.method === "percent" || c.currency === currency)
    .map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      source: "component",
      percentBp: c.method === "percent" ? c.percent_bp : null,
      amountMinor: c.method === "percent" ? 0 : c.amount_minor!, // percentages are worked out by computeLine
    }));

async function insertLine(
  tx: Queryable,
  ctx: WorkspaceCtx,
  run: PayrollRun,
  c: SourceContract,
  comps: SourceComponent[] | undefined,
  days: Days,
  keep: { units: number | null; manual: PayItem[]; note: string | null } | null,
) {
  const basis = c.pay_basis as Exclude<PayBasis, "none">;
  const kept = keep?.units ?? null;
  const units = basis === "monthly" ? null : basis === "daily" ? (days.worked(c.start_date, c.end_date) ?? kept) : kept;
  const a = computeLine(basis, c.pay_amount_minor!, units, [...componentItems(comps, run.currency), ...(keep?.manual ?? [])]);
  await tx.query(
    `insert into payroll_lines (institution_id, run_id, person_id, contract_id, employee_number, display_name, pay_basis, rate_minor, units, base_minor, days_present, days_absent,
                                paid_leave_days, unpaid_leave_days, items, gross_minor, deductions_minor, net_minor, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      ctx.institution.id,
      run.id,
      c.person_id,
      c.id,
      c.employee_number,
      c.display_name,
      basis,
      c.pay_amount_minor,
      units === null ? null : unitsText(units),
      a.baseMinor,
      tenthsText(days.present),
      tenthsText(days.absent),
      tenthsText(days.paidLeave),
      tenthsText(days.unpaidLeave),
      JSON.stringify(a.items),
      a.grossMinor,
      a.deductionsMinor,
      a.netMinor,
      keep?.note ?? null,
    ],
  );
}

// ───────────── Runs: reading ─────────────

export async function listRuns(ctx: WorkspaceCtx) {
  assertPayroll(ctx);
  return ctxTx(ctx, (tx) =>
    many<PayrollRun & { employees: number; net_minor: number }>(
      tx,
      `${RUN_SELECT}, (select count(*)::int from payroll_lines l where l.run_id=r.id) as employees,
              coalesce((select sum(l.net_minor) from payroll_lines l where l.run_id=r.id), 0)::bigint as net_minor
        ${RUN_FROM} order by r.period_end desc, r.created_at desc limit 200`,
    ),
  );
}

export interface PayrollRunView {
  run: PayrollRun;
  lines: (PayrollLine & { flags: LineFlag[] })[];
  leftOut: LeftOut[];
  totals: { grossMinor: number; deductionsMinor: number; netMinor: number };
  /** Other runs in this currency whose period overlaps: someone could be counted twice. */
  overlapping: { id: string; name: string; status: RunStatus }[];
  /** Set while in review: whether the current user may approve. */
  approval: "allowed" | "own_work" | null;
}

/** Everyone who prepared, changed or submitted a run takes part in preparing it. */
const PREPARING = ["payroll.run_created", "payroll.run_submitted", "payroll.line_changed", "payroll.line_generated", "payroll.line_removed"];
async function helpedPrepare(tx: Queryable, ctx: WorkspaceCtx, run: PayrollRun): Promise<boolean> {
  if (run.prepared_by === ctx.user.id || run.submitted_by === ctx.user.id) return true;
  return !!(await one(tx, "select 1 from audit_events where target_type='payroll_run' and target_id=$1 and actor_user_id=$2 and action = any($3::text[]) limit 1", [
    run.id,
    ctx.user.id,
    PREPARING,
  ]));
}

export async function getRun(ctx: WorkspaceCtx, runId: string): Promise<PayrollRunView> {
  assertPayroll(ctx);
  if (!UUID.test(runId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const run = await one<PayrollRun>(tx, `${RUN_SELECT} ${RUN_FROM} where r.id=$1`, [runId]);
    if (!run) throw notFound();
    const rows = await many<PayrollLine>(tx, `${LINE_SELECT} where l.run_id=$1 order by l.display_name, l.employee_number`, [runId]);
    const contracts = await periodContracts(tx, run);
    const components = await periodComponents(tx, run);
    const preparer = await one<{ id: string }>(tx, "select id from people where user_id=$1", [run.prepared_by]);
    const open = run.status === "draft" || run.status === "in_review";
    const lines = rows.map((l) => {
      const mine = contracts.get(l.person_id) ?? [];
      const c = mine.find((x) => x.id === l.contract_id);
      const comps = components.get(l.person_id) ?? [];
      const flags: LineFlag[] = [];
      if (l.net_minor < 0) flags.push("negative_net");
      if (l.pay_basis !== "monthly" && l.units === null) flags.push("units_missing");
      if (c && c.start_date > run.period_start) flags.push("starts_inside");
      if (c && c.end_date !== null && c.end_date < run.period_end) flags.push("ends_inside");
      if (mine.length > 1) flags.push("changed_inside");
      if (c?.employment_end && c.employment_end < run.period_end) flags.push("employment_ended");
      if (Number(l.unpaid_leave_days) > 0) flags.push("unpaid_leave");
      if (Number(l.days_absent) > 0) flags.push("absences");
      if (comps.some((x) => x.method === "fixed" && x.currency !== run.currency)) flags.push("component_currency");
      if (comps.some((x) => x.start_date > run.period_start || (x.end_date !== null && x.end_date < run.period_end))) flags.push("component_partial");
      if (open && eligible(mine, run.currency)?.id !== l.contract_id) flags.push("outdated");
      if (l.person_id === preparer?.id) flags.push("own_line");
      return { ...l, flags };
    });
    const included = new Set(rows.map((l) => l.person_id));
    const employees = await many<Omit<LeftOut, "reason">>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name from employee_profiles ep join people p on p.id=ep.person_id
        where ${employedSql(1, 2)} or ep.person_id = any($3::uuid[]) order by p.display_name, ep.employee_number`,
      [run.period_start, run.period_end, [...contracts.keys()]],
    );
    const leftOut = employees
      .filter((e) => !included.has(e.person_id))
      .map((e): LeftOut => {
        const mine = contracts.get(e.person_id) ?? [];
        if (!mine.length) return { ...e, reason: "no_contract" };
        if (eligible(mine, run.currency)) return { ...e, reason: "not_included" };
        return { ...e, reason: mine.some((c) => c.pay_basis !== "none") ? "other_currency" : "unpaid" };
      });
    const overlapping = await many<PayrollRunView["overlapping"][number]>(
      tx,
      "select id, name, status from payroll_runs where id<>$1 and status<>'cancelled' and currency=$2 and period_start <= $4 and period_end >= $3 order by period_start, created_at",
      [run.id, run.currency, run.period_start, run.period_end],
    );
    return {
      run,
      lines,
      leftOut,
      totals: {
        grossMinor: sumMinor(rows.map((l) => l.gross_minor)),
        deductionsMinor: sumMinor(rows.map((l) => l.deductions_minor)),
        netMinor: sumMinor(rows.map((l) => l.net_minor)),
      },
      overlapping,
      approval: run.status === "in_review" ? ((await helpedPrepare(tx, ctx, run)) ? "own_work" : "allowed") : null,
    };
  });
}

// ───────────── Runs: preparing ─────────────

export async function createRun(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertPayroll(ctx);
  const d = parse(
    z.object({
      requestKey,
      name: name(120),
      periodStart: reqDate,
      periodEnd: reqDate,
      payDate: optDate,
      currency: z.string().trim().toUpperCase().refine(isCurrency, "v.currency"),
    }),
    input,
  );
  if (d.periodEnd < d.periodStart) throw invalid({ periodEnd: "v.dateOrder" });
  if (daysBetween(d.periodStart, d.periodEnd) >= MAX_PERIOD_DAYS) throw invalid({ periodEnd: "workforce.payroll.error.periodLong" });
  try {
    return await ctxTx(ctx, async (tx) => {
      // The form's request key is the run's id, so a double tap opens the first run.
      const load = () => one<PayrollRun>(tx, `${RUN_SELECT} ${RUN_FROM} where r.id=$1`, [d.requestKey]);
      const prev = await load();
      if (prev) {
        if (prev.name === d.name && prev.period_start === d.periodStart && prev.period_end === d.periodEnd && prev.currency === d.currency && prev.pay_date === d.payDate) return { id: prev.id };
        throw conflict("workforce.error.requestReused");
      }
      await tx.query("insert into payroll_runs (id, institution_id, name, period_start, period_end, pay_date, currency, prepared_by) values ($1,$2,$3,$4,$5,$6,$7,$8)", [
        d.requestKey,
        ctx.institution.id,
        d.name,
        d.periodStart,
        d.periodEnd,
        d.payDate,
        d.currency,
        ctx.user.id,
      ]);
      const run = (await load())!;
      const contracts = await periodContracts(tx, run);
      const components = await periodComponents(tx, run);
      const days = await periodDays(tx, ctx, run);
      let lines = 0;
      for (const [pid, list] of contracts) {
        const c = eligible(list, run.currency);
        if (!c) continue;
        await insertLine(tx, ctx, run, c, components.get(pid), days(pid), null);
        lines++;
      }
      await audit(tx, ctx.institution.id, "payroll.run_created", "payroll_run", run.id, { lines });
      return { id: run.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("workforce.error.requestReused");
    throw e;
  }
}

async function lockRun(tx: Queryable, runId: string): Promise<PayrollRun> {
  if (!UUID.test(runId) || !(await one(tx, "select 1 from payroll_runs where id=$1 for update", [runId]))) throw notFound();
  return (await one<PayrollRun>(tx, `${RUN_SELECT} ${RUN_FROM} where r.id=$1`, [runId]))!;
}
function assertDraft(run: PayrollRun) {
  if (run.status !== "draft") throw conflict(run.status === "approved" ? "workforce.payroll.error.approvedFixed" : "workforce.payroll.error.notDraft");
}

/** Lock the run, check it is a draft, and check the line hasn't changed since it was shown (rev). */
async function lockLine(tx: Queryable, runId: string, lineId: string, rev: string | null): Promise<{ run: PayrollRun; line: PayrollLine }> {
  const run = await lockRun(tx, runId);
  const line = UUID.test(lineId) ? await one<PayrollLine>(tx, `${LINE_SELECT} where l.id=$1 and l.run_id=$2`, [lineId, runId]) : null;
  if (!line) throw notFound();
  assertDraft(run);
  if (rev !== null && line.rev !== rev) throw conflict("workforce.error.stale");
  return { run, line };
}
/** Line edits move the run's version on, so nobody submits or approves figures they haven't seen. */
const touchRun = (tx: Queryable, runId: string) => tx.query("update payroll_runs set version=version+1 where id=$1", [runId]);

const unitsOf = (l: PayrollLine) => (l.units === null ? null : parseUnits(l.units));

async function storeLine(tx: Queryable, ctx: WorkspaceCtx, line: PayrollLine, next: { units?: number | null; items?: PayItem[]; note?: string | null }, fields: string[]) {
  const units = next.units === undefined ? unitsOf(line) : next.units;
  const a = computeLine(line.pay_basis, line.rate_minor, units, next.items ?? line.items);
  await tx.query("update payroll_lines set units=$2, base_minor=$3, items=$4, gross_minor=$5, deductions_minor=$6, net_minor=$7, note=$8 where id=$1", [
    line.id,
    units === null ? null : unitsText(units),
    a.baseMinor,
    JSON.stringify(a.items),
    a.grossMinor,
    a.deductionsMinor,
    a.netMinor,
    next.note === undefined ? line.note : next.note,
  ]);
  await touchRun(tx, line.run_id);
  await audit(tx, ctx.institution.id, "payroll.line_changed", "payroll_run", line.run_id, { lineId: line.id, fields });
}

const rev = z.string().min(1, "v.invalid");

export async function updateLine(ctx: WorkspaceCtx, runId: string, lineId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(z.object({ rev, units: z.string().trim().nullish(), note: optText(500) }), input);
  await ctxTx(ctx, async (tx) => {
    const { run, line } = await lockLine(tx, runId, lineId, d.rev);
    let units: number | null = null;
    if (line.pay_basis !== "monthly" && d.units) {
      units = parseUnits(d.units);
      if (units === null) throw invalid({ units: "workforce.payroll.error.units" });
      const days = daysBetween(run.period_start, run.period_end) + 1;
      if (units > days * (line.pay_basis === "hourly" ? 24 : 1) * 100) throw invalid({ units: "workforce.payroll.error.unitsMax" });
    }
    const fields = [...(units !== unitsOf(line) ? ["units"] : []), ...(d.note !== line.note ? ["note"] : [])];
    if (fields.length) await storeLine(tx, ctx, line, { units, note: d.note }, fields);
  });
}

export async function addLineItem(ctx: WorkspaceCtx, runId: string, lineId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(z.object({ rev, requestKey, kind: z.enum(["earning", "deduction"]), name: name(80), amount: z.string().nullish(), reason: name(300) }), input);
  await ctxTx(ctx, async (tx) => {
    const { run, line } = await lockLine(tx, runId, lineId, null);
    const amountMinor = amountOrThrow(d.amount, run.currency);
    if (amountMinor === 0) throw invalid({ amount: "workforce.error.amount" });
    const prev = line.items.find((i) => i.id === d.requestKey);
    if (prev) {
      if (prev.kind === d.kind && prev.name === d.name && prev.amountMinor === amountMinor && prev.reason === d.reason) return;
      throw conflict("workforce.error.requestReused");
    }
    if (line.rev !== d.rev) throw conflict("workforce.error.stale");
    await storeLine(tx, ctx, line, { items: [...line.items, { id: d.requestKey, name: d.name, kind: d.kind, amountMinor, source: "manual", reason: d.reason }] }, ["items"]);
  });
}

/** Take a manual item out of the sums. It stays visible on the line with the reason. */
export async function removeLineItem(ctx: WorkspaceCtx, runId: string, lineId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(z.object({ rev, itemId: z.string().min(1), reason: name(300) }), input);
  await ctxTx(ctx, async (tx) => {
    const { line } = await lockLine(tx, runId, lineId, null);
    const item = line.items.find((i) => i.id === d.itemId);
    if (!item || item.source !== "manual") throw notFound();
    if (item.removedReason) return;
    if (line.rev !== d.rev) throw conflict("workforce.error.stale");
    await storeLine(tx, ctx, line, { items: line.items.map((i) => (i.id === d.itemId ? { ...i, removedReason: d.reason } : i)) }, ["items"]);
  });
}

/**
 * Generate one person's line again from their contract, components and recorded days, or add a
 * person who isn't in the run yet. Manual items, the note and typed units are kept (daily units are
 * counted again when attendance is recorded). A person without a matching contract leaves the run.
 */
export async function generateLine(ctx: WorkspaceCtx, runId: string, personId: string): Promise<{ removed: boolean }> {
  assertPayroll(ctx);
  if (!UUID.test(personId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    const old = await one<PayrollLine>(tx, `${LINE_SELECT} where l.run_id=$1 and l.person_id=$2`, [runId, personId]);
    const c = eligible((await periodContracts(tx, run, personId)).get(personId), run.currency);
    if (!old && !c) throw notFound();
    assertDraft(run);
    if (old) await tx.query("delete from payroll_lines where id=$1", [old.id]);
    if (c) {
      const keep = old ? { units: old.pay_basis === c.pay_basis ? unitsOf(old) : null, manual: old.items.filter((i) => i.source === "manual"), note: old.note } : null;
      const comps = (await periodComponents(tx, run, personId)).get(personId);
      await insertLine(tx, ctx, run, c, comps, (await periodDays(tx, ctx, run, personId))(personId), keep);
    }
    await touchRun(tx, runId);
    await audit(tx, ctx.institution.id, c ? "payroll.line_generated" : "payroll.line_removed", "payroll_run", runId, { personId });
    return { removed: !c };
  });
}

/** Take a person out of a draft run, for example in a later run that corrects a few people. */
export async function removeLine(ctx: WorkspaceCtx, runId: string, lineId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(z.object({ rev }), input);
  await ctxTx(ctx, async (tx) => {
    const { line } = await lockLine(tx, runId, lineId, d.rev);
    await tx.query("delete from payroll_lines where id=$1", [line.id]);
    await touchRun(tx, runId);
    await audit(tx, ctx.institution.id, "payroll.line_removed", "payroll_run", runId, { personId: line.person_id });
  });
}

// ───────────── Runs: review ─────────────

const versionSchema = z.object({ version: z.coerce.number().int().positive() });
function assertVersion(run: PayrollRun, version: number) {
  if (run.version !== version) throw conflict("workforce.error.stale");
}
function assertInReview(run: PayrollRun) {
  if (run.status !== "in_review") throw conflict(run.status === "approved" ? "workforce.payroll.error.approvedFixed" : "workforce.payroll.error.notInReview");
}

export async function submitRun(ctx: WorkspaceCtx, runId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const { version } = parse(versionSchema, input);
  await ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status === "in_review" && run.submitted_by === ctx.user.id) return; // retry after a lost response
    assertDraft(run);
    assertVersion(run, version);
    const c = (await one<{ n: number; negative: number; missing: number }>(
      tx,
      `select count(*)::int as n, count(*) filter (where net_minor < 0)::int as negative,
              count(*) filter (where pay_basis<>'monthly' and units is null)::int as missing from payroll_lines where run_id=$1`,
      [runId],
    ))!;
    const blocked = !c.n ? "empty" : c.negative ? "negativeNet" : c.missing ? "unitsMissing" : null;
    if (blocked) throw new AppError("validation", `workforce.payroll.error.${blocked}`);
    await tx.query("update payroll_runs set status='in_review', submitted_by=$2, submitted_at=now(), version=version+1 where id=$1", [runId, ctx.user.id]);
    await audit(tx, ctx.institution.id, "payroll.run_submitted", "payroll_run", runId, { lines: c.n });
  });
}

export async function approveRun(ctx: WorkspaceCtx, runId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const { version } = parse(versionSchema, input);
  await ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status === "approved" && run.approved_by === ctx.user.id) return; // retry after a lost response
    assertInReview(run);
    if (await helpedPrepare(tx, ctx, run)) throw forbidden("workforce.payroll.error.selfApproval");
    assertVersion(run, version);
    await tx.query("update payroll_runs set status='approved', approved_by=$2, approved_at=now(), version=version+1 where id=$1", [runId, ctx.user.id]);
    await audit(tx, ctx.institution.id, "payroll.run_approved", "payroll_run", runId, {});
  });
}

export async function returnRun(ctx: WorkspaceCtx, runId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const d = parse(versionSchema.extend({ note: name(1000) }), input);
  await ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    assertInReview(run);
    assertVersion(run, d.version);
    await tx.query("update payroll_runs set status='draft', review_note=$2, version=version+1 where id=$1", [runId, d.note]);
    await audit(tx, ctx.institution.id, "payroll.run_returned", "payroll_run", runId, {});
  });
}

export async function cancelRun(ctx: WorkspaceCtx, runId: string, input: unknown): Promise<void> {
  assertPayroll(ctx);
  const { version } = parse(versionSchema, input);
  await ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status === "cancelled") return;
    if (run.status === "approved") throw conflict("workforce.payroll.error.approvedFixed");
    assertVersion(run, version);
    await tx.query("update payroll_runs set status='cancelled', version=version+1 where id=$1", [runId]);
    await audit(tx, ctx.institution.id, "payroll.run_cancelled", "payroll_run", runId, {});
  });
}

// ───────────── Export ─────────────

/** Written into every file: whoever opens it may never see TamDan's own screens. */
export const EXPORT_NOTICE =
  "These amounts come from the institution's own contracts and components. No tax or other statutory rule has been applied. They need review by someone qualified in local rules before anyone is paid. This file is not proof of payment.";

export async function payrollCsv(ctx: WorkspaceCtx, runId: string): Promise<{ filename: string; csv: string }> {
  assertPayroll(ctx);
  return ctxTx(ctx, async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "approved") throw forbidden("workforce.payroll.error.notApproved");
    const lines = await many<PayrollLine>(tx, `${LINE_SELECT} where l.run_id=$1 order by l.display_name, l.employee_number`, [runId]);
    const counted = (l: PayrollLine, kind: PayItem["kind"]) => l.items.filter((i) => i.kind === kind && !i.removedReason);
    // One column per component name and kind; manual items with the same name share its column.
    const columns = (kind: PayItem["kind"]) => [...new Set(lines.flatMap((l) => counted(l, kind).map((i) => i.name)))].sort((a, b) => a.localeCompare(b));
    const earnings = columns("earning");
    const deductions = columns("deduction");
    const money = (n: number) => minorToDecimal(n, run.currency);
    const cell = (l: PayrollLine, kind: PayItem["kind"], n: string) =>
      money(
        sumMinor(
          counted(l, kind)
            .filter((i) => i.name === n)
            .map((i) => i.amountMinor),
        ),
      );
    const csv = csvWithMeta(
      ctx,
      [
        ["run", run.name],
        ["period_start", run.period_start],
        ["period_end", run.period_end],
        ["pay_date", run.pay_date ?? ""],
        ["notice", EXPORT_NOTICE],
      ],
      [
        "employee_number",
        "display_name",
        "contract_reference",
        "currency",
        "pay_basis",
        "rate",
        "units",
        "base",
        ...earnings.map((n) => `earning: ${n}`),
        "gross",
        ...deductions.map((n) => `deduction: ${n}`),
        "deductions_total",
        "net",
        "days_present",
        "days_absent",
        "paid_leave_days",
        "unpaid_leave_days",
        "note",
      ],
      lines.map((l) => [
        l.employee_number,
        l.display_name,
        l.contract_reference,
        run.currency,
        l.pay_basis,
        money(l.rate_minor),
        l.units ?? "",
        money(l.base_minor),
        ...earnings.map((n) => cell(l, "earning", n)),
        money(l.gross_minor),
        ...deductions.map((n) => cell(l, "deduction", n)),
        money(l.deductions_minor),
        money(l.net_minor),
        l.days_present,
        l.days_absent,
        l.paid_leave_days,
        l.unpaid_leave_days,
        l.note ?? "",
      ]),
    );
    await tx.query("update payroll_runs set last_exported_at=now() where id=$1", [runId]);
    await audit(tx, ctx.institution.id, "export.payroll", "payroll_run", runId, { rows: lines.length });
    return { filename: `payroll-${run.period_start}-to-${run.period_end}-${run.currency}.csv`, csv };
  });
}
