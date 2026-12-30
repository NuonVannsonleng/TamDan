// Admissions (phase 2, milestone 5): admission cycles, applications and the decision workflow
// that turns an accepted applicant into a student record.
//
// Two kinds of caller:
//  - Staff, through a WorkspaceCtx. Permissions admissions.view / admissions.manage, scoped by
//    the cycle's campus. SQL runs in ctxTx, so row-level security applies.
//  - Applicants, who have no membership. They are identified only by their own signed-in account:
//    every applicant statement filters on applicant_user_id = user.id. There is no lookup of an
//    application or a student by name, student ID, birth date or code. Applying never creates a
//    membership; accepting does not either. Workspace access comes only from an invitation that
//    staff explicitly send after enrolling, accepted by the same account.
//
// How applicant queries reach the database (deliberate choice):
//  - Inside one institution, applicant reads and writes run in tenantTx({ institutionId, userId }).
//    tenantTx needs no membership: it switches to the non-privileged tamdan_app role and pins the
//    institution, so row-level security confines every statement to that institution even if a
//    filter were wrong, and each statement also filters on applicant_user_id. This is safer than
//    the privileged connection.
//  - The privileged connection (systemQuery) is used only to (a) resolve an institution from its
//    public slug (as loadWorkspaceCtx does), (b) find which institution holds an application id,
//    always with applicant_user_id = user.id in the WHERE clause, and (c) list the applicant's own
//    applications across institutions, filtered by applicant_user_id. Rate limits use their own
//    table. Nothing about other applicants or the institution's records is read there.
import { z } from "zod";
import { many, one, systemQuery, tenantTx, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCampus, assertCan, assertModule, campusScope, can, ctxTx, findInstitutionBySlug, inCampusScope, type WorkspaceCtx } from "../access/context";
import { rateLimit } from "../auth/rate-limit";
import { isIsoDate, todayInTz } from "@/lib/dates";
import { MODULE_REQUIRES, type ModuleKey } from "@/lib/templates";
import type { UserRow } from "./accounts";
import { audit } from "./audit";
import { insertStudent, nfc } from "./students";
import { createInvitation } from "./invitations";

// ───────────── Shared ─────────────

export const APPLICATION_STATUSES = ["draft", "submitted", "under_review", "accepted", "waitlisted", "rejected", "withdrawn", "enrolled"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
/** Statuses staff can see and filter by (drafts stay private to the applicant). */
export const STAFF_STATUSES = ["submitted", "under_review", "accepted", "waitlisted", "rejected", "withdrawn", "enrolled"] as const;
/** Statuses after a decision: only then is the decision note shown to the applicant. */
export const DECIDED_STATUSES: ApplicationStatus[] = ["accepted", "waitlisted", "rejected", "enrolled"];
/** The applicant may withdraw before a decision. */
export const WITHDRAWABLE: ApplicationStatus[] = ["draft", "submitted", "under_review"];

export type DecisionTarget = "under_review" | "accepted" | "waitlisted" | "rejected";
const TRANSITIONS: Partial<Record<ApplicationStatus, DecisionTarget[]>> = {
  submitted: ["under_review"],
  under_review: ["accepted", "waitlisted", "rejected"],
  waitlisted: ["accepted", "rejected"],
};
export function allowedDecisions(status: string): DecisionTarget[] {
  return TRANSITIONS[status as ApplicationStatus] ?? [];
}

/** Marks a staff-only event note recording a capacity override (the UI shows a translated label). */
export const OVERRIDE_PREFIX = "[capacity-override] ";

export const STATEMENT_MAX = 4000;

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: unknown): s is string => typeof s === "string" && uuidRe.test(s);
const uuid = z.string().uuid();
const optUuid = z
  .union([z.literal(""), z.string().uuid()])
  .nullable()
  .optional()
  .transform((v) => v || null);
const isoDate = z.string().refine(isIsoDate, "v.date");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
const optEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .nullable()
  .optional()
  .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "v.email")
  .transform((v) => v || null);
const optDate = z
  .union([z.literal(""), isoDate])
  .nullable()
  .optional()
  .transform((v) => v || null);
const bool = z
  .union([z.boolean(), z.literal("on"), z.literal("true"), z.literal("false"), z.literal("")])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");
const version = z.coerce.number().int().positive();

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

/** Same rule as moduleEnabled(ctx), for pages that have no workspace context. */
function moduleOn(modules: Partial<Record<ModuleKey, boolean>>, m: ModuleKey) {
  if (modules[m] === false) return false;
  return (MODULE_REQUIRES[m] ?? []).every((dep) => modules[dep] !== false);
}

const OPEN_SQL = (alias: string, todayParam: string) =>
  `(${alias}.status = 'open' and ${alias}.opens_on <= ${todayParam}::date and ${alias}.closes_on >= ${todayParam}::date)`;

// ───────────── Public: open cycles ─────────────

interface PublicInstitution {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  type: string;
  logo_url: string | null;
  accent_color: string | null;
  is_demo: boolean;
  verified_at: Date | null;
}
type ShownInstitution = Omit<PublicInstitution, "id">;
const shown = ({ id: _id, ...i }: PublicInstitution): ShownInstitution => i;

/** The institution behind a public slug, only when active and taking applications. */
async function publicInstitution(slug: string): Promise<PublicInstitution | null> {
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]{2,39}$/i.test(slug)) return null;
  const inst = await findInstitutionBySlug(slug);
  if (!inst || inst.status !== "active" || !moduleOn(inst.modules, "admissions")) return null;
  return { id: inst.id, slug: inst.slug, name: inst.name, timezone: inst.timezone, type: inst.type, logo_url: inst.logo_url, accent_color: inst.accent_color, is_demo: inst.is_demo, verified_at: inst.verified_at };
}

export interface PublicCycle {
  id: string;
  name: string;
  program_name: string | null;
  campus_name: string;
  instructions: string | null;
  opens_on: string;
  closes_on: string;
}

const PUBLIC_CYCLE_SQL = `select c.id, c.name, p.name as program_name, cp.name as campus_name, c.instructions, c.opens_on, c.closes_on
  from admission_cycles c join campuses cp on cp.id = c.campus_id left join programs p on p.id = c.program_id`;

/**
 * What an institution chose to publish: its open cycles (status open and today, in the
 * institution's time zone, between the opening and closing dates). null when the institution does
 * not exist, is suspended, has admissions off or has nothing open — callers show the same 404 for
 * all of these so the page never reveals whether an institution exists.
 */
export async function listOpenCycles(slug: string, opts: { today?: string } = {}): Promise<{ institution: ShownInstitution; cycles: PublicCycle[] } | null> {
  const inst = await publicInstitution(slug);
  if (!inst) return null;
  const today = opts.today ?? todayInTz(inst.timezone);
  const cycles = await tenantTx({ institutionId: inst.id, userId: null }, (tx) =>
    many<PublicCycle>(tx, `${PUBLIC_CYCLE_SQL} where ${OPEN_SQL("c", "$1")} order by c.closes_on, c.name`, [today]),
  );
  if (!cycles.length) return null;
  return { institution: shown(inst), cycles };
}

/** One open cycle for the application form, or null (same 404 rules as listOpenCycles). */
export async function getOpenCycle(slug: string, cycleId: string, opts: { today?: string } = {}): Promise<{ institution: ShownInstitution; cycle: PublicCycle } | null> {
  if (!isUuid(cycleId)) return null;
  const inst = await publicInstitution(slug);
  if (!inst) return null;
  const today = opts.today ?? todayInTz(inst.timezone);
  const cycle = await tenantTx({ institutionId: inst.id, userId: null }, (tx) => one<PublicCycle>(tx, `${PUBLIC_CYCLE_SQL} where c.id = $1 and ${OPEN_SQL("c", "$2")}`, [cycleId, today]));
  return cycle ? { institution: shown(inst), cycle } : null;
}

// ───────────── Applicant side ─────────────

export type ApplicantUser = Pick<UserRow, "id" | "email" | "email_verified_at">;

export interface MyApplication {
  id: string;
  cycle_id: string;
  cycle_name: string;
  program_name: string | null;
  campus_name: string;
  institution_name: string;
  institution_slug: string;
  status: ApplicationStatus;
  given_name: string;
  family_name: string;
  local_name: string | null;
  birth_date: string | null;
  email: string | null;
  phone: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  previous_school: string | null;
  statement: string | null;
  submitted_at: Date | null;
  decided_at: Date | null;
  /** Shown only once a decision has been made. */
  decision_note: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  /** The cycle is open today (drafts can still be completed and submitted). */
  cycle_open: boolean;
  closes_on: string;
  /** The institution's time zone, for showing dates. */
  timezone: string;
}

const MY_APP_COLUMNS = `a.id, a.cycle_id, c.name as cycle_name, p.name as program_name, cp.name as campus_name,
  i.name as institution_name, i.slug as institution_slug, a.status, a.given_name, a.family_name, a.local_name, a.birth_date,
  a.email, a.phone, a.guardian_name, a.guardian_phone, a.previous_school, a.statement, a.submitted_at, a.decided_at,
  a.decision_note, a.version, a.created_at, a.updated_at, c.closes_on, i.timezone,
  (c.status = 'open' and c.opens_on <= (now() at time zone i.timezone)::date and c.closes_on >= (now() at time zone i.timezone)::date) as cycle_open`;
const MY_APP_FROM = `applications a join admission_cycles c on c.id = a.cycle_id join campuses cp on cp.id = c.campus_id
  left join programs p on p.id = c.program_id join institutions i on i.id = a.institution_id`;

function maskDecision<T extends { status: string; decision_note: string | null }>(r: T): T {
  if (!DECIDED_STATUSES.includes(r.status as ApplicationStatus)) r.decision_note = null;
  return r;
}

function assertVerified(user: ApplicantUser) {
  if (!user.email_verified_at) throw new AppError("unverified", "error.verifyFirst");
}

/** The applicant's own current (not withdrawn) application in a cycle, if any. */
export async function getMyApplicationForCycle(user: ApplicantUser, slug: string, cycleId: string): Promise<MyApplication | null> {
  if (!isUuid(cycleId)) return null;
  const inst = await findInstitutionBySlug(String(slug));
  if (!inst) return null;
  const r = await tenantTx({ institutionId: inst.id, userId: user.id }, (tx) =>
    one<MyApplication>(
      tx,
      `select ${MY_APP_COLUMNS} from ${MY_APP_FROM} where a.cycle_id = $1 and a.applicant_user_id = $2 and a.status <> 'withdrawn'`,
      [cycleId, user.id],
    ),
  );
  return r ? maskDecision(r) : null;
}

/** All of the applicant's own applications, across institutions, newest first. */
export async function listMyApplications(user: ApplicantUser): Promise<MyApplication[]> {
  const rows = await systemQuery<MyApplication>(
    `select ${MY_APP_COLUMNS} from ${MY_APP_FROM} where a.applicant_user_id = $1 order by a.updated_at desc limit 100`,
    [user.id],
  );
  return rows.map(maskDecision);
}

/** One of the applicant's own applications. Another applicant's id is "not found". */
export async function getMyApplication(user: ApplicantUser, applicationId: string): Promise<MyApplication> {
  if (!isUuid(applicationId)) throw notFound();
  const [r] = await systemQuery<MyApplication>(`select ${MY_APP_COLUMNS} from ${MY_APP_FROM} where a.id = $1 and a.applicant_user_id = $2`, [
    applicationId,
    user.id,
  ]);
  if (!r) throw notFound();
  return maskDecision(r);
}

const name = (max: number) => z.string().trim().max(max).transform((v) => v.normalize("NFC"));
const draftSchema = z.object({
  givenName: name(80).optional().default(""),
  familyName: name(80).optional().default(""),
  localName: optText(160),
  birthDate: optDate,
  email: optEmail,
  phone: optText(40),
  guardianName: optText(160),
  guardianPhone: optText(40),
  previousSchool: optText(160),
  statement: z
    .string()
    .trim()
    .max(STATEMENT_MAX, "admissions.error.statementTooLong")
    .nullable()
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null)),
  version: z
    .union([z.literal(""), version])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v)),
});
type ApplicationInput = z.output<typeof draftSchema>;

/** Rules for submitting: names, birth date and a way to contact the applicant. */
function submitProblems(d: ApplicationInput, today: string): Record<string, string> {
  const f: Record<string, string> = {};
  if (!d.givenName) f.givenName = "v.required";
  if (!d.familyName) f.familyName = "v.required";
  if (!d.birthDate) f.birthDate = "v.required";
  else if (d.birthDate > today) f.birthDate = "admissions.error.birthFuture";
  if (!d.email && !d.phone) {
    f.email = "admissions.error.contactRequired";
    f.phone = "admissions.error.contactRequired";
  }
  return f;
}

/**
 * Start or save the applicant's application in an open cycle; with mode "submit" also submit it.
 * Only drafts can be edited. One active application per applicant per cycle.
 */
export async function saveApplication(
  user: ApplicantUser,
  slug: string,
  cycleId: string,
  input: unknown,
  mode: "draft" | "submit",
  opts: { today?: string } = {},
): Promise<{ id: string; status: ApplicationStatus; version: number }> {
  assertVerified(user);
  if (mode === "submit") await rateLimit(`apply-submit:${user.id}`, 10, 3600);
  else await rateLimit(`apply-save:${user.id}`, 60, 3600);
  const d = parse(draftSchema, input);
  if (!isUuid(cycleId)) throw notFound();
  const inst = await publicInstitution(slug);
  if (!inst) throw notFound();
  const today = opts.today ?? todayInTz(inst.timezone);
  if (mode === "submit") {
    const problems = submitProblems(d, today);
    if (Object.keys(problems).length) throw invalid(problems);
  }
  try {
    return await tenantTx({ institutionId: inst.id, userId: user.id }, async (tx) => {
      const cycle = await one<{ id: string; open: boolean }>(tx, `select c.id, ${OPEN_SQL("c", "$2")} as open from admission_cycles c where c.id = $1`, [cycleId, today]);
      if (!cycle) throw notFound();
      if (!cycle.open) throw conflict("admissions.error.cycleClosed");
      const cur = await one<{ id: string; status: ApplicationStatus; version: number }>(
        tx,
        "select id, status, version from applications where cycle_id = $1 and applicant_user_id = $2 and status <> 'withdrawn' for update",
        [cycleId, user.id],
      );
      if (cur && cur.status !== "draft") throw conflict("admissions.error.alreadySubmitted");
      if (cur && d.version !== null && d.version !== cur.version) throw conflict("admissions.error.versionConflict");
      const status: ApplicationStatus = mode === "submit" ? "submitted" : "draft";
      const values = [d.givenName, d.familyName, d.localName, d.birthDate, d.email, d.phone, d.guardianName, d.guardianPhone, d.previousSchool, d.statement];
      let row: { id: string; version: number };
      if (cur) {
        row = (await one<{ id: string; version: number }>(
          tx,
          `update applications set given_name=$3, family_name=$4, local_name=$5, birth_date=$6, email=$7, phone=$8, guardian_name=$9,
                  guardian_phone=$10, previous_school=$11, statement=$12, status=$13,
                  submitted_at = case when $13 = 'submitted' then now() else submitted_at end,
                  version = version + 1, updated_at = now()
            where id = $1 and applicant_user_id = $2 returning id, version`,
          [cur.id, user.id, ...values, status],
        ))!;
      } else {
        row = (await one<{ id: string; version: number }>(
          tx,
          `insert into applications (institution_id, cycle_id, applicant_user_id, given_name, family_name, local_name, birth_date, email, phone,
                  guardian_name, guardian_phone, previous_school, statement, status, submitted_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $14 = 'submitted' then now() else null end) returning id, version`,
          [inst.id, cycleId, user.id, ...values, status],
        ))!;
        await addEvent(tx, inst.id, row.id, null, "draft", null, user.id);
      }
      if (mode === "submit") {
        await addEvent(tx, inst.id, row.id, "draft", "submitted", null, user.id);
        await audit(tx, inst.id, "application.submitted", "application", row.id, { cycleId }, user.id);
      }
      return { id: row.id, status, version: row.version };
    });
  } catch (e) {
    if (isUniqueViolation(e, "applications_one_per_cycle")) throw conflict("admissions.error.alreadySubmitted");
    throw e;
  }
}

/** Withdraw the applicant's own application before a decision. */
export async function withdrawApplication(user: ApplicantUser, applicationId: string, input: unknown = {}) {
  if (!isUuid(applicationId)) throw notFound();
  const d = parse(z.object({ version: z.union([z.literal(""), version]).optional() }), input);
  const [loc] = await systemQuery<{ institution_id: string }>("select institution_id from applications where id = $1 and applicant_user_id = $2", [applicationId, user.id]);
  if (!loc) throw notFound();
  await tenantTx({ institutionId: loc.institution_id, userId: user.id }, async (tx) => {
    const a = await one<{ status: ApplicationStatus; version: number; cycle_id: string }>(
      tx,
      "select status, version, cycle_id from applications where id = $1 and applicant_user_id = $2 for update",
      [applicationId, user.id],
    );
    if (!a) throw notFound();
    if (!WITHDRAWABLE.includes(a.status)) throw conflict("admissions.error.cannotWithdraw");
    if (d.version && d.version !== a.version) throw conflict("admissions.error.versionConflict");
    await tx.query("update applications set status='withdrawn', version = version + 1, updated_at = now() where id = $1 and applicant_user_id = $2", [applicationId, user.id]);
    await addEvent(tx, loc.institution_id, applicationId, a.status, "withdrawn", null, user.id);
    await audit(tx, loc.institution_id, "application.withdrawn", "application", applicationId, { cycleId: a.cycle_id, from: a.status }, user.id);
  });
}

async function addEvent(tx: Queryable, institutionId: string, applicationId: string, from: string | null, to: string, note: string | null, byUser: string) {
  await tx.query("insert into application_events (institution_id, application_id, from_status, to_status, note, by_user) values ($1,$2,$3,$4,$5,$6)", [
    institutionId,
    applicationId,
    from,
    to,
    note,
    byUser,
  ]);
}

// ───────────── Staff: cycles ─────────────

export interface CycleRow {
  id: string;
  name: string;
  campus_id: string;
  campus_name: string;
  program_id: string | null;
  program_name: string | null;
  opens_on: string;
  closes_on: string;
  status: "draft" | "open" | "closed";
  capacity: number | null;
  instructions: string | null;
  is_open_now: boolean;
  /** Applications staff can see (everything except drafts). */
  applications: number;
  /** Accepted plus enrolled: what counts against capacity. */
  placed: number;
  created_at: Date;
}

const CYCLE_SQL = (todayParam: string) => `select c.id, c.name, c.campus_id, cp.name as campus_name, c.program_id, p.name as program_name, c.opens_on, c.closes_on,
    c.status, c.capacity, c.instructions, ${OPEN_SQL("c", todayParam)} as is_open_now, c.created_at,
    (select count(*)::int from applications a where a.cycle_id = c.id and a.status <> 'draft') as applications,
    (select count(*)::int from applications a where a.cycle_id = c.id and a.status in ('accepted','enrolled')) as placed
  from admission_cycles c join campuses cp on cp.id = c.campus_id left join programs p on p.id = c.program_id`;

function staffView(ctx: WorkspaceCtx) {
  assertModule(ctx, "admissions");
  assertCan(ctx, "admissions.view");
}
function staffManage(ctx: WorkspaceCtx) {
  assertModule(ctx, "admissions");
  assertCan(ctx, "admissions.manage");
}

export async function listCycles(ctx: WorkspaceCtx): Promise<CycleRow[]> {
  staffView(ctx);
  const scope = campusScope(ctx, "admissions.view");
  return ctxTx(ctx, (tx) =>
    many<CycleRow>(tx, `${CYCLE_SQL("$1")} where ($2::uuid[] is null or c.campus_id = any($2::uuid[])) order by (c.status = 'closed'), c.opens_on desc, c.name`, [ctx.today, scope]),
  );
}

async function loadCycle(tx: Queryable, ctx: WorkspaceCtx, cycleId: string): Promise<CycleRow> {
  if (!isUuid(cycleId)) throw notFound();
  const c = await one<CycleRow>(tx, `${CYCLE_SQL("$2")} where c.id = $1`, [cycleId, ctx.today]);
  // Outside the caller's campus scope looks exactly like a missing cycle.
  if (!c || !inCampusScope(ctx, "admissions.view", c.campus_id)) throw notFound();
  return c;
}

export async function getCycle(ctx: WorkspaceCtx, cycleId: string): Promise<CycleRow & { counts: Record<string, number> }> {
  staffView(ctx);
  return ctxTx(ctx, async (tx) => {
    const c = await loadCycle(tx, ctx, cycleId);
    const counts: Record<string, number> = {};
    for (const r of await many<{ status: string; n: number }>(tx, "select status, count(*)::int as n from applications where cycle_id = $1 and status <> 'draft' group by status", [cycleId]))
      counts[r.status] = r.n;
    return { ...c, counts };
  });
}

const cycleSchema = z
  .object({
    name: z.string().trim().min(1, "v.required").max(120),
    campusId: uuid,
    programId: optUuid,
    opensOn: isoDate,
    closesOn: isoDate,
    capacity: z
      .union([z.literal(""), z.null(), z.coerce.number().int("v.invalid").min(1, "v.invalid").max(100000)])
      .optional()
      .transform((v) => (v === "" || v === null || v === undefined ? null : v)),
    instructions: optText(4000),
  })
  .refine((d) => d.closesOn >= d.opensOn, { path: ["closesOn"], message: "v.dateOrder" });

async function checkCycleRefs(tx: Queryable, d: z.output<typeof cycleSchema>) {
  if (!(await one(tx, "select 1 from campuses where id = $1 and archived_at is null", [d.campusId]))) throw invalid({ campusId: "v.invalid" });
  if (d.programId && !(await one(tx, "select 1 from programs where id = $1 and archived_at is null", [d.programId]))) throw invalid({ programId: "v.invalid" });
}

export async function createCycle(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  staffManage(ctx);
  const d = parse(cycleSchema, input);
  assertCampus(ctx, "admissions.manage", d.campusId);
  return ctxTx(ctx, async (tx) => {
    await checkCycleRefs(tx, d);
    const r = await one<{ id: string }>(
      tx,
      `insert into admission_cycles (institution_id, name, campus_id, program_id, opens_on, closes_on, capacity, instructions, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [ctx.institution.id, nfc(d.name), d.campusId, d.programId, d.opensOn, d.closesOn, d.capacity, d.instructions, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "admission_cycle.created", "admission_cycle", r!.id, { campusId: d.campusId, programId: d.programId });
    return r!;
  });
}

export async function updateCycle(ctx: WorkspaceCtx, cycleId: string, input: unknown) {
  staffManage(ctx);
  const d = parse(cycleSchema, input);
  await ctxTx(ctx, async (tx) => {
    const cur = await loadCycle(tx, ctx, cycleId);
    assertCampus(ctx, "admissions.manage", cur.campus_id);
    assertCampus(ctx, "admissions.manage", d.campusId);
    await checkCycleRefs(tx, d);
    // Applications belong to the cycle's campus; moving a cycle with applications would move them too.
    if (d.campusId !== cur.campus_id && cur.applications > 0) throw invalid({ campusId: "admissions.error.campusLocked" });
    const next = { name: nfc(d.name), campus_id: d.campusId, program_id: d.programId, opens_on: d.opensOn, closes_on: d.closesOn, capacity: d.capacity, instructions: d.instructions };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => (cur[k] ?? null) !== (next[k] ?? null));
    if (!changed.length) return;
    await tx.query("update admission_cycles set name=$2, campus_id=$3, program_id=$4, opens_on=$5, closes_on=$6, capacity=$7, instructions=$8 where id=$1", [
      cycleId,
      next.name,
      next.campus_id,
      next.program_id,
      next.opens_on,
      next.closes_on,
      next.capacity,
      next.instructions,
    ]);
    await audit(tx, ctx.institution.id, "admission_cycle.updated", "admission_cycle", cycleId, { fields: changed });
  });
}

/** Open or close a cycle. Applicants can apply only while it is open and within its dates. */
export async function setCycleStatus(ctx: WorkspaceCtx, cycleId: string, status: unknown) {
  staffManage(ctx);
  const s = parse(z.enum(["open", "closed"]), status);
  await ctxTx(ctx, async (tx) => {
    const cur = await loadCycle(tx, ctx, cycleId);
    assertCampus(ctx, "admissions.manage", cur.campus_id);
    if (cur.status === s) return;
    await tx.query("update admission_cycles set status=$2 where id=$1", [cycleId, s]);
    await audit(tx, ctx.institution.id, `admission_cycle.${s === "open" ? "opened" : "closed"}`, "admission_cycle", cycleId, { from: cur.status });
  });
}

// ───────────── Staff: applications ─────────────

export interface ApplicationListRow {
  id: string;
  given_name: string;
  family_name: string;
  local_name: string | null;
  status: ApplicationStatus;
  submitted_at: Date | null;
  decided_at: Date | null;
  updated_at: Date;
  student_person_id: string | null;
}

export async function listApplications(
  ctx: WorkspaceCtx,
  cycleId: string,
  f: { status?: string } = {},
): Promise<{ cycle: CycleRow; rows: ApplicationListRow[]; counts: Record<string, number> }> {
  staffView(ctx);
  const status = (STAFF_STATUSES as readonly string[]).includes(f.status ?? "") ? f.status! : null;
  return ctxTx(ctx, async (tx) => {
    const cycle = await loadCycle(tx, ctx, cycleId);
    const rows = await many<ApplicationListRow>(
      tx,
      `select id, given_name, family_name, local_name, status, submitted_at, decided_at, updated_at, student_person_id
         from applications where cycle_id = $1 and status <> 'draft' and ($2::text is null or status = $2)
        order by array_position(array['submitted','under_review','waitlisted','accepted','enrolled','rejected','withdrawn'], status), submitted_at nulls last, family_name, given_name
        limit 500`,
      [cycleId, status],
    );
    const counts: Record<string, number> = {};
    for (const r of await many<{ status: string; n: number }>(tx, "select status, count(*)::int as n from applications where cycle_id = $1 and status <> 'draft' group by status", [cycleId]))
      counts[r.status] = r.n;
    return { cycle, rows, counts };
  });
}

export interface ApplicationDetail {
  id: string;
  cycle: CycleRow;
  status: ApplicationStatus;
  given_name: string;
  family_name: string;
  local_name: string | null;
  birth_date: string | null;
  email: string | null;
  phone: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  previous_school: string | null;
  statement: string | null;
  submitted_at: Date | null;
  decided_at: Date | null;
  decided_by_name: string | null;
  decision_note: string | null;
  student_person_id: string | null;
  student_number: string | null;
  version: number;
  updated_at: Date;
  /** The email of the applicant's own TamDan account (where a student invitation would go). */
  account_email: string;
  events: { id: string; from_status: string | null; to_status: string; note: string | null; by_name: string | null; created_at: Date }[];
}

export async function getApplication(ctx: WorkspaceCtx, applicationId: string): Promise<ApplicationDetail> {
  staffView(ctx);
  if (!isUuid(applicationId)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const a = await one<Omit<ApplicationDetail, "cycle" | "events"> & { cycle_id: string }>(
      tx,
      `select a.id, a.cycle_id, a.status, a.given_name, a.family_name, a.local_name, a.birth_date, a.email, a.phone, a.guardian_name, a.guardian_phone,
              a.previous_school, a.statement, a.submitted_at, a.decided_at, du.display_name as decided_by_name, a.decision_note,
              a.student_person_id, sp.student_number, a.version, a.updated_at, u.email as account_email
         from applications a join users u on u.id = a.applicant_user_id left join users du on du.id = a.decided_by
         left join student_profiles sp on sp.person_id = a.student_person_id
        where a.id = $1 and a.status <> 'draft'`,
      [applicationId],
    );
    if (!a) throw notFound();
    const cycle = await loadCycle(tx, ctx, a.cycle_id);
    const events = await many<ApplicationDetail["events"][number]>(
      tx,
      `select e.id, e.from_status, e.to_status, e.note, u.display_name as by_name, e.created_at
         from application_events e left join users u on u.id = e.by_user where e.application_id = $1 order by e.created_at, (e.from_status is not null), e.id`,
      [applicationId],
    );
    const { cycle_id: _c, ...rest } = a;
    void _c;
    return { ...rest, cycle, events };
  });
}

const decisionSchema = z.object({
  to: z.enum(["under_review", "accepted", "waitlisted", "rejected"]),
  note: optText(2000),
  version,
  override: bool,
  overrideReason: optText(500),
});

/**
 * Move an application through review: submitted → under_review → accepted | waitlisted | rejected,
 * and waitlisted → accepted | rejected. Rejecting and waitlisting need a decision note (shown to
 * the applicant). Accepting beyond the cycle's capacity needs an explicit override with a reason.
 */
export async function decideApplication(ctx: WorkspaceCtx, applicationId: string, input: unknown): Promise<{ status: ApplicationStatus; version: number; warnings: string[] }> {
  staffManage(ctx);
  if (!isUuid(applicationId)) throw notFound();
  const d = parse(decisionSchema, input);
  if ((d.to === "rejected" || d.to === "waitlisted") && !d.note) throw invalid({ note: "admissions.error.noteRequired" });
  return ctxTx(ctx, async (tx) => {
    const a = await one<{ status: ApplicationStatus; version: number; cycle_id: string }>(
      tx,
      "select status, version, cycle_id from applications where id = $1 and status <> 'draft' for update",
      [applicationId],
    );
    if (!a) throw notFound();
    const cycle = await loadCycle(tx, ctx, a.cycle_id);
    assertCampus(ctx, "admissions.manage", cycle.campus_id);
    if (a.version !== d.version) throw conflict("admissions.error.versionConflict");
    if (!allowedDecisions(a.status).includes(d.to)) throw conflict("admissions.error.badTransition");
    const warnings: string[] = [];
    let eventNote = d.note;
    if (d.to === "accepted" && cycle.capacity !== null) {
      // Lock the cycle row so two simultaneous acceptances cannot both take the last place.
      await tx.query("select 1 from admission_cycles where id = $1 for update", [cycle.id]);
      const placed = (await one<{ n: number }>(tx, "select count(*)::int as n from applications where cycle_id = $1 and status in ('accepted','enrolled')", [cycle.id]))!.n;
      if (placed >= cycle.capacity) {
        if (!d.override) throw conflict("admissions.error.capacityFull", { capacity: cycle.capacity, placed });
        if (!d.overrideReason) throw invalid({ overrideReason: "admissions.error.overrideReasonRequired" });
        eventNote = `${OVERRIDE_PREFIX}${d.overrideReason}${d.note ? `\n${d.note}` : ""}`;
      }
      if (placed + 1 >= cycle.capacity) warnings.push("capacityReached");
    }
    const decision = d.to !== "under_review";
    const r = await one<{ version: number }>(
      tx,
      `update applications set status = $2, version = version + 1, updated_at = now(),
              decided_by = case when $3 then $4::uuid else decided_by end,
              decided_at = case when $3 then now() else decided_at end,
              decision_note = case when $3 then $5 else decision_note end
        where id = $1 returning version`,
      [applicationId, d.to, decision, ctx.user.id, d.note],
    );
    await addEvent(tx, ctx.institution.id, applicationId, a.status, d.to, eventNote, ctx.user.id);
    await audit(tx, ctx.institution.id, "application.status_changed", "application", applicationId, {
      cycleId: cycle.id,
      from: a.status,
      to: d.to,
      ...(eventNote?.startsWith(OVERRIDE_PREFIX) ? { capacityOverride: true } : {}),
    });
    return { status: d.to, version: r!.version, warnings };
  });
}

/** Sections an accepted applicant can be placed in: open sections of the cycle's campus. */
export async function sectionsForCycle(ctx: WorkspaceCtx, cycleId: string) {
  staffManage(ctx);
  return ctxTx(ctx, async (tx) => {
    const c = await loadCycle(tx, ctx, cycleId);
    return many<{ id: string; name: string; period_name: string | null; capacity: number | null; enrolled: number; same_program: boolean }>(
      tx,
      `select s.id, s.name, ap.name as period_name, s.capacity,
              (select count(*)::int from enrollments e where e.section_id = s.id and e.end_date is null) as enrolled,
              (s.program_id is not distinct from $2::uuid and $2::uuid is not null) as same_program
         from sections s left join academic_periods ap on ap.id = s.period_id
        where s.campus_id = $1 and s.archived_at is null and (s.end_date is null or s.end_date >= $3) and (ap.end_date is null or ap.end_date >= $3)
        order by same_program desc, s.name limit 200`,
      [c.campus_id, c.program_id, ctx.today],
    );
  });
}

/** A free student number for an admitted applicant, like ADM-2027-001. Staff can change it. */
export async function suggestStudentNumber(ctx: WorkspaceCtx): Promise<string> {
  staffManage(ctx);
  const prefix = `ADM-${ctx.today.slice(0, 4)}-`;
  return ctxTx(ctx, async (tx) => {
    const rows = await many<{ student_number: string }>(tx, "select student_number from student_profiles where student_number like $1", [`${prefix}%`]);
    const max = rows.reduce((m, r) => Math.max(m, Number.parseInt(r.student_number.slice(prefix.length), 10) || 0), 0);
    return `${prefix}${String(max + 1).padStart(3, "0")}`;
  });
}

const enrollSchema = z.object({
  version,
  studentNumber: z.string().trim().min(1, "v.required").max(40),
  startDate: isoDate,
  sectionId: optUuid,
  invite: bool,
});

/**
 * Enroll an accepted applicant. In one transaction: create the person and student record on the
 * cycle's campus, the program enrollment (when the cycle has a program), an optional section
 * enrollment, and link the application (status enrolled). Then, only if staff ticked it, invite
 * the applicant's own account as a student of that record; access starts only when they accept.
 */
export async function enrollApplicant(ctx: WorkspaceCtx, applicationId: string, input: unknown): Promise<{ personId: string; invited: boolean; warnings: string[] }> {
  staffManage(ctx);
  if (!isUuid(applicationId)) throw notFound();
  const d = parse(enrollSchema, input);
  // Check before creating anything, so a refused invitation never leaves a half-done enrollment.
  if (d.invite && !can(ctx, "invitations.manage")) throw forbidden("admissions.error.cannotInvite");
  let accountEmail = "";
  let warnings: string[] = [];
  let personId: string;
  try {
    personId = await ctxTx(ctx, async (tx) => {
      const a = await one<{
        status: ApplicationStatus;
        version: number;
        cycle_id: string;
        student_person_id: string | null;
        given_name: string;
        family_name: string;
        local_name: string | null;
        birth_date: string | null;
        email: string | null;
        phone: string | null;
        guardian_name: string | null;
        guardian_phone: string | null;
        account_email: string;
      }>(
        tx,
        `select a.status, a.version, a.cycle_id, a.student_person_id, a.given_name, a.family_name, a.local_name, a.birth_date, a.email, a.phone,
                a.guardian_name, a.guardian_phone, u.email as account_email
           from applications a join users u on u.id = a.applicant_user_id where a.id = $1 and a.status <> 'draft' for update of a`,
        [applicationId],
      );
      if (!a) throw notFound();
      const cycle = await loadCycle(tx, ctx, a.cycle_id);
      assertCampus(ctx, "admissions.manage", cycle.campus_id);
      if (a.status === "enrolled" || a.student_person_id) throw conflict("admissions.error.alreadyEnrolled");
      if (a.version !== d.version) throw conflict("admissions.error.versionConflict");
      if (a.status !== "accepted") throw conflict("admissions.error.notAccepted");
      accountEmail = a.account_email;
      const pid = await insertStudent(
        tx,
        ctx,
        {
          studentNumber: d.studentNumber,
          displayName: `${a.given_name} ${a.family_name}`.trim(),
          localName: a.local_name,
          latinName: null,
          email: a.email,
          phone: a.phone,
          birthDate: a.birth_date,
          campusId: cycle.campus_id,
          enrollmentDate: d.startDate,
          emergencyContactName: a.guardian_name,
          emergencyContactPhone: a.guardian_phone,
        },
        "admission",
      );
      if (cycle.program_id) {
        await tx.query("insert into program_enrollments (institution_id, person_id, program_id, start_date) values ($1,$2,$3,$4)", [ctx.institution.id, pid, cycle.program_id, d.startDate]);
        await audit(tx, ctx.institution.id, "program.enrolled", "person", pid, { programId: cycle.program_id, source: "admission" });
      }
      if (d.sectionId) {
        const s = await one<{ campus_id: string; capacity: number | null; n: number }>(
          tx,
          `select s.campus_id, s.capacity, (select count(*)::int from enrollments e where e.section_id = s.id and (e.end_date is null or e.end_date >= $2)) as n
             from sections s where s.id = $1 and s.archived_at is null for update`,
          [d.sectionId, d.startDate],
        );
        if (!s || s.campus_id !== cycle.campus_id) throw invalid({ sectionId: "v.invalid" });
        if (s.capacity !== null && s.n >= s.capacity) throw invalid({ sectionId: "people.error.sectionFull" });
        await tx.query("insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5)", [
          ctx.institution.id,
          pid,
          d.sectionId,
          d.startDate,
          ctx.user.id,
        ]);
        await audit(tx, ctx.institution.id, "enrollment.created", "person", pid, { sectionId: d.sectionId, startDate: d.startDate, source: "admission" });
      }
      await tx.query("update applications set status = 'enrolled', student_person_id = $2, version = version + 1, updated_at = now() where id = $1", [applicationId, pid]);
      await addEvent(tx, ctx.institution.id, applicationId, "accepted", "enrolled", null, ctx.user.id);
      await audit(tx, ctx.institution.id, "application.enrolled", "application", applicationId, { cycleId: cycle.id, personId: pid, sectionId: d.sectionId });
      if (!a.email && !a.phone) warnings = [...warnings, "noContact"];
      return pid;
    });
  } catch (e) {
    if (isUniqueViolation(e, "student_profiles_institution_id_student_number_key")) throw invalid({ studentNumber: "people.error.studentIdTaken" });
    throw e;
  }
  let invited = false;
  if (d.invite && accountEmail) {
    await createInvitation(ctx, { email: accountEmail, role: "student", personId });
    invited = true;
  }
  return { personId, invited, warnings };
}
