// Employment contracts (phase 3). A draft can be edited or cancelled. Once signed, its terms never
// change: an amendment is a new contract that supersedes it, and ending it only brings the end date
// forward. TamDan records that a contract was signed and when; it stores no signature.
// Pay is private: contracts.manage (in campus scope) and the employee's own signed contracts only.
// Everyone else, directors and supervisors included, gets "not found".
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, can, ctxTx, type WorkspaceCtx } from "../access/context";
import { isCurrency, parseMoney } from "@/lib/money";
import { addDays } from "@/lib/dates";
import { audit } from "./audit";
import { EMPLOYMENT_TYPES } from "./employees";
import { employeeScopeSql, realDate } from "./staff-attendance";
import { likeTerm } from "./students";

export const PAY_BASES = ["monthly", "daily", "hourly", "none"] as const;
export type PayBasis = (typeof PAY_BASES)[number];
export const CONTRACT_FILTERS = ["current", "starting", "ending", "drafts", "ended", "all"] as const;
export type ContractFilter = (typeof CONTRACT_FILTERS)[number];
/** Highest pay amount accepted (minor units): keeps rate × units inside the exact integer range. */
export const MAX_PAY_MINOR = 1_000_000_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ContractPhase = "draft" | "upcoming" | "current" | "ended" | "cancelled";
export interface ContractRow {
  id: string;
  person_id: string;
  employee_number: string;
  display_name: string;
  local_name: string | null;
  reference: string;
  job_title: string;
  employment_type: string;
  start_date: string;
  end_date: string | null;
  hours_per_week: string | null;
  pay_basis: PayBasis;
  pay_amount_minor: number | null;
  currency: string;
  terms: string | null;
  status: "draft" | "signed" | "cancelled";
  signed_on: string | null;
  supersedes_id: string | null;
  supersedes_reference: string | null;
  end_reason: string | null;
  version: number;
  created_at: Date;
  employment_end: string | null;
  /** The contract that replaces this one, if one was drafted or signed. */
  next_id: string | null;
  next_reference: string | null;
  next_status: "draft" | "signed" | null;
  phase: ContractPhase;
}

const SELECT = `
  select c.id, c.person_id, ep.employee_number, p.display_name, p.local_name, c.reference, c.job_title, c.employment_type, c.start_date, c.end_date,
         c.hours_per_week, c.pay_basis, c.pay_amount_minor, c.currency, c.terms, c.status, c.signed_on, c.supersedes_id, o.reference as supersedes_reference,
         c.end_reason, c.version, c.created_at, ep.end_date as employment_end, n.id as next_id, n.reference as next_reference, n.status as next_status
    from employment_contracts c
    join employee_profiles ep on ep.person_id=c.person_id and ep.institution_id=c.institution_id
    join people p on p.id=c.person_id
    left join employment_contracts o on o.id=c.supersedes_id
    left join lateral (select x.id, x.reference, x.status from employment_contracts x where x.supersedes_id=c.id and x.status<>'cancelled' order by (x.status='signed') desc, x.created_at desc limit 1) n on true`;

const withPhase = (c: Omit<ContractRow, "phase">, today: string): ContractRow => ({
  ...c,
  phase: c.status === "draft" || c.status === "cancelled" ? c.status : c.start_date > today ? "upcoming" : c.end_date !== null && c.end_date < today ? "ended" : "current",
});

function guard(ctx: WorkspaceCtx): string[] | null {
  assertModule(ctx, "contracts");
  assertCan(ctx, "contracts.manage");
  return campusScope(ctx, "contracts.manage");
}

// ───────────── Reading ─────────────

export async function listContracts(ctx: WorkspaceCtx, f: { filter?: ContractFilter; q?: string; personId?: string; page?: number; pageSize?: number } = {}) {
  const scope = guard(ctx);
  const filter = f.filter ?? "current";
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 5), 200);
  const page = Math.max(f.page ?? 1, 1);
  if (f.personId && !UUID.test(f.personId)) throw notFound();
  const phase: Record<ContractFilter, string> = {
    current: "c.status='signed' and c.start_date <= $1 and (c.end_date is null or c.end_date >= $1)",
    starting: "c.status='signed' and c.start_date > $1",
    ending: "c.status='signed' and c.start_date <= $1 and c.end_date between $1::date and $1::date + 60",
    drafts: "c.status='draft' and $1::date is not null",
    ended: "c.status='signed' and c.end_date < $1",
    all: "$1::date is not null",
  };
  const where = `${phase[filter]} and ${employeeScopeSql(2)} and ($3::uuid is null or c.person_id=$3)
    and ($4::text is null or lower(p.display_name) like $4 or lower(coalesce(p.local_name,'')) like $4 or lower(ep.employee_number) like $4 or lower(c.reference) like $4)`;
  const params = [ctx.today, scope, f.personId ?? null, f.q?.trim() ? likeTerm(f.q) : null];
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(
      tx,
      `select count(*)::int as n from employment_contracts c join employee_profiles ep on ep.person_id=c.person_id join people p on p.id=c.person_id where ${where}`,
      params,
    ))!.n;
    const order = filter === "ending" ? "c.end_date, p.display_name" : f.personId ? "c.start_date desc, c.created_at desc" : "p.display_name, c.start_date desc";
    const rows = await many<Omit<ContractRow, "phase">>(tx, `${SELECT} where ${where} order by ${order}, c.id limit ${pageSize} offset ${(page - 1) * pageSize}`, params);
    return { rows: rows.map((r) => withPhase(r, ctx.today)), total, page, pageSize };
  });
}

export interface EmployeeWithoutContract {
  person_id: string;
  employee_number: string;
  display_name: string;
  job_title: string;
  /** Start of a signed contract that hasn't begun yet. */
  next_start: string | null;
  draft_id: string | null;
}

/** Current employees with no signed contract covering today. */
export async function employeesWithoutContract(ctx: WorkspaceCtx): Promise<EmployeeWithoutContract[]> {
  const scope = guard(ctx);
  return ctxTx(ctx, (tx) =>
    many<EmployeeWithoutContract>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name, ep.job_title,
              (select min(c.start_date) from employment_contracts c where c.person_id=ep.person_id and c.status='signed' and c.start_date > $1) as next_start,
              (select c.id from employment_contracts c where c.person_id=ep.person_id and c.status='draft' order by c.created_at desc limit 1) as draft_id
         from employee_profiles ep join people p on p.id=ep.person_id
        where (ep.end_date >= $1 or (ep.end_date is null and ep.status='active')) and ${employeeScopeSql(2)}
          and not exists (select 1 from employment_contracts c where c.person_id=ep.person_id and c.status='signed' and c.start_date <= $1 and (c.end_date is null or c.end_date >= $1))
        order by p.display_name, ep.employee_number`,
      [ctx.today, scope],
    ),
  );
}

/** Employees a new contract can be prepared for. */
export async function contractEmployees(ctx: WorkspaceCtx) {
  const scope = guard(ctx);
  return ctxTx(ctx, (tx) =>
    many<{ person_id: string; employee_number: string; display_name: string; job_title: string; employment_type: string; start_date: string }>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name, ep.job_title, ep.employment_type, ep.start_date
         from employee_profiles ep join people p on p.id=ep.person_id
        where (ep.end_date >= $1 or (ep.end_date is null and ep.status='active')) and ${employeeScopeSql(2)} and ep.person_id <> $3
        order by p.display_name, ep.employee_number`,
      [ctx.today, scope, ctx.personId],
    ),
  );
}

export interface ContractView extends ContractRow {
  viewer: "manager" | "self";
  /** The person has a contract note in the older HR record. */
  older_note: boolean;
}

export async function getContract(ctx: WorkspaceCtx, id: string): Promise<ContractView> {
  assertModule(ctx, "contracts");
  if (!UUID.test(id)) throw notFound();
  const manager = can(ctx, "contracts.manage");
  if (!manager && !ctx.isEmployee) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const c = manager
      ? await one<Omit<ContractRow, "phase">>(tx, `${SELECT} where c.id=$1 and (${employeeScopeSql(2)} or (c.person_id=$3 and c.status='signed'))`, [id, campusScope(ctx, "contracts.manage"), ctx.personId])
      : await one<Omit<ContractRow, "phase">>(tx, `${SELECT} where c.id=$1 and c.person_id=$2 and c.status='signed'`, [id, ctx.personId]);
    if (!c) throw notFound();
    const older =
      manager && can(ctx, "employees.hr")
        ? await one(tx, "select 1 from employee_hr_records where person_id=$1 and (contract_reference is not null or contract_end is not null)", [c.person_id])
        : null;
    // An amendment that is still a draft is the managers' working paper, not the employee's contract.
    if (!manager && c.next_status === "draft") Object.assign(c, { next_id: null, next_reference: null, next_status: null });
    return { ...withPhase(c, ctx.today), viewer: manager ? "manager" : "self", older_note: !!older };
  });
}

/** The signed-in employee's own signed contracts, newest first. */
export async function myContracts(ctx: WorkspaceCtx): Promise<ContractRow[]> {
  assertModule(ctx, "contracts");
  if (!ctx.isEmployee) throw notFound();
  const rows = await ctxTx(ctx, (tx) => many<Omit<ContractRow, "phase">>(tx, `${SELECT} where c.person_id=$1 and c.status='signed' order by c.start_date desc`, [ctx.personId]));
  return rows.map((r) => withPhase(r, ctx.today));
}

// ───────────── Drafts ─────────────

const blankNull = (v: string | null | undefined) => v || null;
const termsSchema = z
  .object({
    reference: z.string().trim().min(1, "v.required").max(60).transform((v) => v.normalize("NFC")),
    jobTitle: z.string().trim().min(1, "v.required").max(80).transform((v) => v.normalize("NFC")),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    startDate: z.string().refine(realDate, "v.date"),
    endDate: z.union([z.literal(""), z.string().refine(realDate, "v.date")]).nullish().transform(blankNull),
    hoursPerWeek: z
      .string()
      .trim()
      .nullish()
      .transform(blankNull)
      .refine((v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 168), "workforce.contracts.error.hours"),
    payBasis: z.enum(PAY_BASES),
    payAmount: z.string().trim().max(40).nullish().transform(blankNull),
    currency: z.string().trim().toUpperCase().refine(isCurrency, "v.currency"),
    terms: z.string().trim().max(10_000).nullish().transform((v) => (v ? v.normalize("NFC") : null)),
  })
  .transform((d, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if (d.endDate && d.endDate < d.startDate) issue("endDate", "v.dateOrder");
    let payMinor: number | null = null;
    if (d.payBasis !== "none") {
      if (d.payAmount === null) issue("payAmount", "v.required");
      else {
        payMinor = parseMoney(d.payAmount, d.currency);
        if (payMinor === null || payMinor > MAX_PAY_MINOR) issue("payAmount", "workforce.error.amount");
      }
    }
    return { ...d, payMinor };
  });
type Terms = z.output<typeof termsSchema>;

function parseTerms(input: unknown): Terms {
  const r = termsSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

/** Setting your own pay would be awarding it to yourself. */
function assertNotOwn(ctx: WorkspaceCtx, personId: string) {
  if (personId === ctx.personId) throw forbidden("workforce.contracts.error.own");
}

async function assertPersonInScope(tx: Queryable, scope: string[] | null, personId: string) {
  if (!UUID.test(personId) || !(await one(tx, `select 1 from employee_profiles ep where ep.person_id=$1 and ${employeeScopeSql(2)}`, [personId, scope]))) throw notFound();
}

interface Stored {
  id: string;
  person_id: string;
  status: "draft" | "signed" | "cancelled";
  start_date: string;
  end_date: string | null;
  signed_on: string | null;
  end_reason: string | null;
  supersedes_id: string | null;
  version: number;
}
/**
 * Lock the person's employee record, then the contract. Every change to contracts of one person
 * goes through this lock, so two signatures can't both pass the overlap check.
 */
async function lockContract(tx: Queryable, ctx: WorkspaceCtx, scope: string[] | null, id: string): Promise<Stored> {
  const ref = UUID.test(id) ? await one<{ person_id: string }>(tx, "select person_id from employment_contracts where id=$1", [id]) : null;
  if (!ref) throw notFound();
  await assertPersonInScope(tx, scope, ref.person_id);
  assertNotOwn(ctx, ref.person_id);
  await tx.query("select 1 from employee_profiles where person_id=$1 for update", [ref.person_id]);
  return (await one<Stored>(tx, "select id, person_id, status, start_date, end_date, signed_on, end_reason, supersedes_id, version from employment_contracts where id=$1 for update", [id]))!;
}

const versionOf = (input: unknown): number => {
  const v = Number((input as { version?: unknown } | null)?.version);
  if (!Number.isInteger(v) || v < 1) throw invalid({ version: "v.invalid" });
  return v;
};
function assertVersion(c: Stored, version: number) {
  if (c.version !== version) throw conflict("workforce.error.stale");
}

async function insertDraft(tx: Queryable, ctx: WorkspaceCtx, personId: string, d: Terms, supersedesId: string | null, requestKey: string): Promise<{ id: string }> {
  // The form's request key is the new contract's id, so a double tap finds the first draft.
  const prev = await one<{ person_id: string; reference: string; supersedes_id: string | null }>(tx, "select person_id, reference, supersedes_id from employment_contracts where id=$1", [requestKey]);
  if (prev) {
    if (prev.person_id === personId && prev.reference === d.reference && prev.supersedes_id === supersedesId) return { id: requestKey };
    throw conflict("workforce.error.requestReused");
  }
  await tx.query(
    `insert into employment_contracts (id, institution_id, person_id, reference, job_title, employment_type, start_date, end_date, hours_per_week, pay_basis, pay_amount_minor, currency, terms, supersedes_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [requestKey, ctx.institution.id, personId, d.reference, d.jobTitle, d.employmentType, d.startDate, d.endDate, d.hoursPerWeek, d.payBasis, d.payMinor, d.currency, d.terms, supersedesId, ctx.user.id],
  );
  await audit(tx, ctx.institution.id, supersedesId ? "contract.amendment_drafted" : "contract.drafted", "employment_contract", requestKey, supersedesId ? { supersedes: supersedesId } : {});
  return { id: requestKey };
}

const keyOf = (input: unknown): string => {
  const k = (input as { requestKey?: unknown } | null)?.requestKey;
  if (typeof k !== "string" || !UUID.test(k)) throw invalid({ requestKey: "v.invalid" });
  return k.toLowerCase();
};

async function uniqueReference<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e, "employment_contracts_ref_uq")) throw invalid({ reference: "workforce.contracts.error.reference" });
    if (isUniqueViolation(e)) throw conflict("workforce.error.requestReused");
    throw e;
  }
}

export async function createContract(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  const scope = guard(ctx);
  const d = parseTerms(input);
  const personId = String((input as { personId?: unknown }).personId ?? "");
  if (!personId) throw invalid({ personId: "v.required" });
  const key = keyOf(input);
  return uniqueReference(() =>
    ctxTx(ctx, async (tx) => {
      await assertPersonInScope(tx, scope, personId);
      assertNotOwn(ctx, personId);
      return insertDraft(tx, ctx, personId, d, null, key);
    }),
  );
}

export async function updateContract(ctx: WorkspaceCtx, id: string, input: unknown): Promise<{ id: string }> {
  const scope = guard(ctx);
  const version = versionOf(input);
  const d = parseTerms(input);
  return uniqueReference(() =>
    ctxTx(ctx, async (tx) => {
      const c = await lockContract(tx, ctx, scope, id);
      if (c.status !== "draft") throw conflict("workforce.contracts.error.notDraft");
      assertVersion(c, version);
      if (c.supersedes_id) await assertAfterOriginal(tx, c.supersedes_id, d.startDate);
      await tx.query(
        `update employment_contracts set reference=$2, job_title=$3, employment_type=$4, start_date=$5, end_date=$6, hours_per_week=$7, pay_basis=$8,
                pay_amount_minor=$9, currency=$10, terms=$11, version=version+1 where id=$1`,
        [id, d.reference, d.jobTitle, d.employmentType, d.startDate, d.endDate, d.hoursPerWeek, d.payBasis, d.payMinor, d.currency, d.terms],
      );
      await audit(tx, ctx.institution.id, "contract.updated", "employment_contract", id, {});
      return { id };
    }),
  );
}

export async function cancelContract(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  const scope = guard(ctx);
  const version = versionOf(input);
  await ctxTx(ctx, async (tx) => {
    const c = await lockContract(tx, ctx, scope, id);
    if (c.status === "cancelled") return;
    if (c.status !== "draft") throw conflict("workforce.contracts.error.notDraft");
    assertVersion(c, version);
    await tx.query("update employment_contracts set status='cancelled', version=version+1 where id=$1", [id]);
    await audit(tx, ctx.institution.id, "contract.cancelled", "employment_contract", id, {});
  });
}

// ───────────── Signing, amending, ending ─────────────

async function assertAfterOriginal(tx: Queryable, originalId: string, startDate: string): Promise<Stored> {
  const o = await one<Stored>(tx, "select id, person_id, status, start_date, end_date, signed_on, end_reason, supersedes_id, version from employment_contracts where id=$1 for update", [originalId]);
  if (!o || o.status !== "signed") throw conflict("workforce.contracts.error.notSigned");
  if (startDate <= o.start_date) throw invalid({ startDate: "workforce.contracts.error.amendStart" });
  return o;
}

/**
 * Record that a draft was signed. Signing an amendment ends the contract it supersedes the day
 * before the new one starts (an earlier end stays as it is).
 */
export async function signContract(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  const scope = guard(ctx);
  const version = versionOf(input);
  const signedOn = String((input as { signedOn?: unknown }).signedOn ?? "");
  if (!realDate(signedOn)) throw invalid({ signedOn: signedOn ? "v.date" : "v.required" });
  if (signedOn > ctx.today) throw invalid({ signedOn: "workforce.contracts.error.signedFuture" });
  await ctxTx(ctx, async (tx) => {
    const c = await lockContract(tx, ctx, scope, id);
    if (c.status === "signed" && c.signed_on === signedOn) return; // retry after a lost response
    if (c.status !== "draft") throw conflict("workforce.contracts.error.notDraft");
    assertVersion(c, version);
    if (c.supersedes_id) {
      const o = await assertAfterOriginal(tx, c.supersedes_id, c.start_date);
      const last = addDays(c.start_date, -1);
      if (o.end_date === null || o.end_date > last) {
        await tx.query("update employment_contracts set end_date=$2, version=version+1 where id=$1", [o.id, last]);
        await audit(tx, ctx.institution.id, "contract.superseded", "employment_contract", o.id, { by: id });
      }
    }
    const clash = await one<{ reference: string }>(
      tx,
      `select reference from employment_contracts where person_id=$1 and id<>$2 and status='signed'
          and start_date <= coalesce($4::date, 'infinity'::date) and coalesce(end_date, 'infinity'::date) >= $3::date limit 1`,
      [c.person_id, id, c.start_date, c.end_date],
    );
    if (clash) throw conflict("workforce.contracts.error.overlap", { reference: clash.reference });
    await tx.query("update employment_contracts set status='signed', signed_on=$2, version=version+1 where id=$1", [id, signedOn]);
    await audit(tx, ctx.institution.id, "contract.signed", "employment_contract", id, { signedOn });
  });
}

/** Draft new terms for a signed contract. The signed contract stays in force until this is signed. */
export async function amendContract(ctx: WorkspaceCtx, id: string, input: unknown): Promise<{ id: string }> {
  const scope = guard(ctx);
  const d = parseTerms(input);
  const key = keyOf(input);
  return uniqueReference(() =>
    ctxTx(ctx, async (tx) => {
      const c = await lockContract(tx, ctx, scope, id);
      if (c.status !== "signed") throw conflict("workforce.contracts.error.notSigned");
      await assertAfterOriginal(tx, id, d.startDate);
      const next = await one<{ id: string }>(tx, "select id from employment_contracts where supersedes_id=$1 and status<>'cancelled' and id<>$2 limit 1", [id, key]);
      if (next) throw conflict("workforce.contracts.error.alreadyAmended", { id: next.id });
      return insertDraft(tx, ctx, c.person_id, d, id, key);
    }),
  );
}

/** Bring the end of a signed contract forward, with a reason. A later end needs an amendment. */
export async function endContract(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  const scope = guard(ctx);
  const version = versionOf(input);
  const r = z
    .object({ endDate: z.string().min(1, "v.required").refine(realDate, "v.date"), reason: z.string().trim().min(1, "v.required").max(500).transform((v) => v.normalize("NFC")) })
    .safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const { endDate, reason } = r.data;
  await ctxTx(ctx, async (tx) => {
    const c = await lockContract(tx, ctx, scope, id);
    if (c.status !== "signed") throw conflict("workforce.contracts.error.notSigned");
    if (c.end_date === endDate && c.end_reason === reason) return; // retry after a lost response
    assertVersion(c, version);
    if (endDate < c.start_date) throw invalid({ endDate: "v.dateOrder" });
    if (c.end_date !== null && endDate >= c.end_date) throw invalid({ endDate: "workforce.contracts.error.endLater" });
    await tx.query("update employment_contracts set end_date=$2, end_reason=$3, version=version+1 where id=$1", [id, endDate, reason]);
    await audit(tx, ctx.institution.id, "contract.ended", "employment_contract", id, { endDate });
  });
}
