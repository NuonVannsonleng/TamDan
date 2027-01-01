// Access decision (spec section 7): membership → permission → scope → permitted fields.
// The context is rebuilt from the database on every request; nothing is cached across requests,
// so revoked memberships, grants and guardian links take effect on the next request.
import { systemQuery, tenantTx, many, one, type Queryable } from "../db";
import { AppError, forbidden } from "../errors";
import { twoStepBlocks } from "../services/two-step";
import { permissionsForRoles, EMPLOYMENT_ROLES, type Permission, type Role } from "@/lib/permissions";
import { todayInTz, ageOn } from "@/lib/dates";
import { MODULE_REQUIRES, planIncludes, type InstitutionType, type LabelKey, type ListKey, type ModuleKey } from "@/lib/templates";

export interface InstitutionRow {
  id: string;
  slug: string;
  name: string;
  type: InstitutionType;
  country: string;
  language: string;
  timezone: string;
  currency: string;
  accent_color: string | null;
  logo_url: string | null;
  status: "active" | "suspended";
  labels: Partial<Record<LabelKey | ListKey, string>>;
  modules: Partial<Record<ModuleKey, boolean>>;
  working_days: number[];
  setup: Record<string, unknown>;
  setup_completed_at: Date | null;
  is_demo: boolean;
  /** Since when it has the blue tick; null without one. */
  verified_at: Date | null;
  /** People who manage records or money need two-step sign-in here. */
  two_step_required: boolean;
  /** Notices TamDan sends by itself (auto-notices.ts). */
  auto_notices: string[];
}

export interface Grant {
  id: string;
  role: Role;
  campusId: string | null;
  source: string;
}

export interface GuardianScope {
  linkId: string;
  studentPersonId: string;
  canViewAttendance: boolean;
  canViewSchedule: boolean;
  canViewAnnouncements: boolean;
  canViewResults: boolean;
  canViewFees: boolean;
}

/** What the institution's TamDan plan allows today. The database enforces the same terms. */
export interface PlanState {
  /** The period that decides today's state; null when there never was one. */
  periodId: string | null;
  kind: "trial" | "paid" | "free" | "complimentary" | null;
  /** grace: the period ended, everything still works until readOnlyFrom. */
  state: "active" | "grace" | "read_only";
  planId: string | null;
  nameEn: string | null;
  nameKm: string | null;
  /** null = every module. Core modules are always included. */
  modules: string[] | null;
  studentLimit: number | null;
  campusLimit: number | null;
  startsOn: string | null;
  endsOn: string | null;
  readOnlyFrom: string | null;
  /** The real date in the institution's time zone. */
  today: string;
}

export interface WorkspaceCtx {
  user: { id: string; email: string; displayName: string; verified: boolean };
  institution: InstitutionRow;
  membershipId: string;
  /** Null when TamDan itself acts, such as recording a bank payment. */
  joinedAt: Date | null;
  personId: string;
  grants: Grant[];
  roles: Set<Role>;
  perms: Set<Permission>;
  /** Per permission: null = whole institution, array = campus ids. Missing = not held. */
  scope: Map<Permission, string[] | null>;
  /** Sections this person teaches as of today (active employment only). */
  teachingSectionIds: string[];
  guardianOf: GuardianScope[];
  isStudent: boolean;
  /** Has a current (not offboarded) employee record here, whatever their roles. */
  isEmployee: boolean;
  /** Drives or assists on a current transport route (employees only). */
  isRouteStaff: boolean;
  /** Help topics this employee answers. The only way into a confidential topic. */
  helpTopicIds: string[];
  plan: PlanState;
  today: string;
}

export const INSTITUTION_COLUMNS =
  "id, slug, name, type, country, language, timezone, currency, accent_color, logo_url, status, labels, modules, working_days, setup, setup_completed_at, is_demo, two_step_required, auto_notices, institution_verified_at(id) as verified_at";

export async function findInstitutionBySlug(slug: string): Promise<InstitutionRow | null> {
  const rows = await systemQuery<InstitutionRow>(`select ${INSTITUTION_COLUMNS} from institutions where slug=$1`, [
    slug.toLowerCase(),
  ]);
  return rows[0] ?? null;
}

/**
 * Build the workspace context, or null when the user has no active membership there. Also null when the
 * institution requires two-step sign-in for one of their roles and it is off: twoStepBlocks() tells the two apart.
 */
export async function loadWorkspaceCtx(
  user: { id: string; email: string; display_name: string; email_verified_at: Date | null },
  slug: string,
  opts: { today?: string } = {},
): Promise<WorkspaceCtx | null> {
  const inst = await findInstitutionBySlug(slug);
  if (!inst || inst.status !== "active") return null;
  if (inst.two_step_required && (await twoStepBlocks(user.id, inst.slug))) return null;
  const today = opts.today ?? todayInTz(inst.timezone);
  return tenantTx({ institutionId: inst.id, userId: user.id }, async (tx) => {
    const m = await one<{ id: string; person_id: string; created_at: Date }>(
      tx,
      "select id, person_id, created_at from memberships where user_id=$1 and status='active'",
      [user.id],
    );
    if (!m) return null;
    const plan = await loadPlanState(tx, inst.id);
    const emp = await one<{ status: string; end_date: string | null }>(tx, "select status, end_date from employee_profiles where person_id=$1", [m.person_id]);
    const offboarded = !!emp && emp.status === "offboarded" && (emp.end_date === null || emp.end_date < today);
    const grants = (
      await many<{ id: string; role: Role; campus_id: string | null; source: string }>(
        tx,
        "select id, role, campus_id, source from role_grants where membership_id=$1 and revoked_at is null",
        [m.id],
      )
    )
      .map((g) => ({ id: g.id, role: g.role, campusId: g.campus_id, source: g.source }))
      // Employment-related access ends at the offboarding effective date even if scheduled ahead.
      .filter((g) => !(EMPLOYMENT_ROLES.includes(g.role) && offboarded));
    const roles = new Set(grants.map((g) => g.role));
    const perms = permissionsForRoles(roles);
    const scope = new Map<Permission, string[] | null>();
    for (const g of grants) {
      for (const p of permissionsForRoles([g.role])) {
        const cur = scope.get(p);
        if (g.campusId === null || cur === null) scope.set(p, null);
        else scope.set(p, [...(cur ?? []), g.campusId]);
      }
    }
    const teaching = roles.has("teacher")
      ? (
          await many<{ section_id: string }>(
            tx,
            `select distinct ta.section_id from teaching_assignments ta
               join employee_profiles ep on ep.person_id = ta.person_id and ep.institution_id = ta.institution_id
              where ta.person_id=$1 and ta.start_date <= $2 and (ta.end_date is null or ta.end_date >= $2)
                and ep.status='active'`,
            [m.person_id, today],
          )
        ).map((r) => r.section_id)
      : [];
    const guardianOf: GuardianScope[] = roles.has("guardian")
      ? (
          await many<{
            id: string;
            student_person_id: string;
            can_view_attendance: boolean;
            can_view_schedule: boolean;
            can_view_announcements: boolean;
            can_view_results: boolean;
            can_view_fees: boolean;
            student_authorized_at: Date | null;
            birth_date: string | null;
          }>(
            tx,
            `select gl.id, gl.student_person_id, gl.can_view_attendance, gl.can_view_schedule, gl.can_view_announcements,
                    gl.can_view_results, gl.can_view_fees, gl.student_authorized_at, p.birth_date
               from guardian_links gl join people p on p.id = gl.student_person_id
              where gl.guardian_person_id=$1 and gl.revoked_at is null and gl.verified_at is not null
                and (gl.expires_at is null or gl.expires_at > now())`,
            [m.person_id],
          )
        )
          // Adult learners must explicitly authorise guardian access.
          .filter((g) => {
            const age = ageOn(g.birth_date, today);
            return age === null || age < 18 || g.student_authorized_at !== null;
          })
          .map((g) => ({
            linkId: g.id,
            studentPersonId: g.student_person_id,
            canViewAttendance: g.can_view_attendance,
            canViewSchedule: g.can_view_schedule,
            canViewAnnouncements: g.can_view_announcements,
            canViewResults: g.can_view_results,
            canViewFees: g.can_view_fees,
          }))
      : [];
    const isStudent =
      roles.has("student") &&
      !!(await one(tx, "select 1 from student_profiles where person_id=$1 and status='active'", [m.person_id]));
    const isEmployee = !!emp && !offboarded;
    const duties = isEmployee
      ? await one<{ route: boolean; topics: string[] }>(
          tx,
          `select exists (select 1 from transport_routes where archived_at is null and (driver_person_id=$1 or assistant_person_id=$1)) as route,
                  coalesce((select array_agg(a.topic_id::text) from help_topic_agents a where a.person_id=$1), '{}') as topics`,
          [m.person_id],
        )
      : null;
    return {
      user: { id: user.id, email: user.email, displayName: user.display_name, verified: !!user.email_verified_at },
      institution: inst,
      membershipId: m.id,
      joinedAt: m.created_at,
      personId: m.person_id,
      grants,
      roles,
      perms,
      scope,
      teachingSectionIds: teaching,
      guardianOf,
      isStudent,
      isEmployee,
      isRouteStaff: duties?.route ?? false,
      helpTopicIds: duties?.topics ?? [],
      plan,
      today,
    };
  });
}

export async function loadPlanState(q: Queryable, institutionId: string): Promise<PlanState> {
  const p = await one<{
    period_id: string | null; kind: PlanState["kind"]; state: PlanState["state"]; plan_id: string | null; plan_name_en: string | null; plan_name_km: string | null; modules: string[] | null;
    student_limit: number | null; campus_limit: number | null; starts_on: string | null; ends_on: string | null; read_only_from: string | null; today: string;
  }>(q, "select * from plan_status($1)", [institutionId]);
  if (!p) throw new Error("no such institution");
  return {
    periodId: p.period_id,
    kind: p.kind,
    state: p.state,
    planId: p.plan_id,
    nameEn: p.plan_name_en,
    nameKm: p.plan_name_km,
    modules: p.modules,
    studentLimit: p.student_limit,
    campusLimit: p.campus_limit,
    startsOn: p.starts_on,
    endsOn: p.ends_on,
    readOnlyFrom: p.read_only_from,
    today: p.today,
  };
}

export function can(ctx: WorkspaceCtx, p: Permission): boolean {
  return ctx.perms.has(p);
}

export function assertCan(ctx: WorkspaceCtx, p: Permission) {
  if (!ctx.perms.has(p)) throw forbidden();
}

/** Campus filter for a permission: null = all campuses; throws when the permission is not held. */
export function campusScope(ctx: WorkspaceCtx, p: Permission): string[] | null {
  if (!ctx.scope.has(p)) throw forbidden();
  return ctx.scope.get(p) ?? null;
}

export function inCampusScope(ctx: WorkspaceCtx, p: Permission, campusId: string): boolean {
  if (!ctx.scope.has(p)) return false;
  const s = ctx.scope.get(p);
  return s === null || (s ?? []).includes(campusId);
}

export function assertCampus(ctx: WorkspaceCtx, p: Permission, campusId: string) {
  if (!inCampusScope(ctx, p, campusId)) throw forbidden();
}

export function moduleEnabled(ctx: WorkspaceCtx, m: ModuleKey): boolean {
  if (ctx.institution.modules[m] === false) return false;
  // A module that depends on a switched-off module is off too.
  return (MODULE_REQUIRES[m] ?? []).every((dep) => ctx.institution.modules[dep] !== false);
}

export function assertModule(ctx: WorkspaceCtx, m: ModuleKey) {
  if (!moduleEnabled(ctx, m)) throw new AppError("forbidden", "error.moduleDisabled");
}

/** False when the workspace is read-only or its plan leaves this module out: view and export only. */
export function moduleWritable(ctx: WorkspaceCtx, m: ModuleKey): boolean {
  return moduleEnabled(ctx, m) && ctx.plan.state !== "read_only" && planIncludes(ctx.plan.modules, m);
}

/** Shorthand for running tenant-scoped SQL for a context. */
export function ctxTx<T>(ctx: WorkspaceCtx, fn: Parameters<typeof tenantTx<T>>[1]) {
  return tenantTx({ institutionId: ctx.institution.id, userId: ctx.user.id }, fn);
}
