import { z } from "zod";
import { systemQuery, systemTx, one, many } from "../db";
import { AppError, invalid, zodFields, forbidden, isUniqueViolation, conflict } from "../errors";
import { INSTITUTION_TYPES, LABEL_KEYS, LIST_KEYS, MODULES, defaultModules, planIncludes, type SetupStep } from "@/lib/templates";
import { assertCan, ctxTx, INSTITUTION_COLUMNS, type InstitutionRow, type WorkspaceCtx } from "../access/context";
import { audit } from "./audit";
import { startTrial } from "./subscriptions";
import type { UserRow } from "./accounts";

const RESERVED_SLUGS = new Set(["admin", "api", "app", "dev", "platform", "signin", "signup", "create", "invite", "www", "help", "w"]);

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const createInstitutionSchema = z.object({
  name: z.string().trim().min(2, "v.required").max(120),
  type: z.enum(INSTITUTION_TYPES),
  country: z.string().trim().min(2, "v.required").max(60),
  language: z.enum(["en", "km"]),
  timezone: z.string().refine(isValidTimezone, "v.timezone"),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "v.currency").default("USD"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{2,39}$/, "v.slug")
    .refine((s) => !RESERVED_SLUGS.has(s), "v.slugReserved"),
  creationKey: z.string().min(8).max(100),
});

export async function slugAvailable(slug: string): Promise<boolean> {
  const s = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(s) || RESERVED_SLUGS.has(s)) return false;
  const rows = await systemQuery("select 1 from institutions where slug=$1", [s]);
  return rows.length === 0;
}

/**
 * Setup step 1. Creates the institution, its default campus, the creator's local person record,
 * membership and owner grant in one transaction. Idempotent per creationKey so a double submit or
 * a retry after a lost response never creates a duplicate institution.
 * A matching name never grants access to any other institution.
 */
export async function createInstitution(user: UserRow, input: unknown): Promise<{ id: string; slug: string }> {
  if (!user.email_verified_at) throw new AppError("unverified", "error.verifyFirst");
  const r = createInstitutionSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  const prior = await systemQuery<{ id: string; slug: string; created_by: string }>(
    "select id, slug, created_by from institutions where creation_key=$1",
    [d.creationKey],
  );
  if (prior[0]) {
    if (prior[0].created_by !== user.id) throw forbidden();
    return { id: prior[0].id, slug: prior[0].slug };
  }
  try {
    return await systemTx(async (tx) => {
      const inst = await one<{ id: string; slug: string }>(
        tx,
        `insert into institutions (slug, name, type, country, language, timezone, currency, modules, created_by, creation_key, setup)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id, slug`,
        [
          d.slug,
          d.name,
          d.type,
          d.country,
          d.language,
          d.timezone,
          d.currency,
          JSON.stringify(defaultModules(d.type)),
          user.id,
          d.creationKey,
          JSON.stringify({ details: true }),
        ],
      );
      const id = inst!.id;
      await tx.query("insert into campuses (institution_id, name, is_default) values ($1,$2,true)", [id, "Main campus"]);
      const person = await one<{ id: string }>(
        tx,
        "insert into people (institution_id, display_name, email, user_id) values ($1,$2,$3,$4) returning id",
        [id, user.display_name, user.email, user.id],
      );
      const mem = await one<{ id: string }>(
        tx,
        "insert into memberships (institution_id, user_id, person_id) values ($1,$2,$3) returning id",
        [id, user.id, person!.id],
      );
      await tx.query(
        "insert into role_grants (institution_id, membership_id, role, source, granted_by) values ($1,$2,'owner','creator',$3)",
        [id, mem!.id, user.id],
      );
      await startTrial(tx, id);
      await audit(tx, id, "institution.created", "institution", id, { type: d.type }, user.id);
      return { id, slug: inst!.slug };
    });
  } catch (e) {
    if (isUniqueViolation(e, "institutions_slug_key")) throw invalid({ slug: "v.slugTaken" });
    if (isUniqueViolation(e, "institutions_creation_key_key")) {
      const again = await systemQuery<{ id: string; slug: string }>("select id, slug from institutions where creation_key=$1", [
        d.creationKey,
      ]);
      if (again[0]) return again[0];
    }
    throw e;
  }
}

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  type: string;
  logo_url: string | null;
  accent_color: string | null;
  roles: string[];
  setup_completed_at: Date | null;
  is_owner: boolean;
  verified: boolean;
}

/** Institutions where the signed-in user holds an active membership (their own memberships only). */
export async function listMyWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  return systemQuery<WorkspaceSummary>(
    `select i.id, i.slug, i.name, i.type, i.logo_url, i.accent_color, i.setup_completed_at, institution_verified_at(i.id) is not null as verified,
            coalesce(array_agg(distinct g.role) filter (where g.id is not null), '{}') as roles,
            bool_or(g.role = 'owner') is true as is_owner
       from memberships m
       join institutions i on i.id = m.institution_id and i.status = 'active'
       left join role_grants g on g.membership_id = m.id and g.revoked_at is null
      where m.user_id = $1 and m.status = 'active'
      group by i.id
      order by i.name`,
    [userId],
  );
}

/** The user's institutions that TamDan has paused. They can't be opened, but people should know why they are gone. */
export async function listSuspendedWorkspaces(userId: string) {
  return systemQuery<{ id: string; name: string }>(
    `select i.id, i.name from memberships m join institutions i on i.id = m.institution_id
      where m.user_id = $1 and m.status = 'active' and i.status = 'suspended' order by i.name`,
    [userId],
  );
}

/** Institutions this user started but has not finished setting up (resume instead of duplicating). */
export async function unfinishedSetups(userId: string) {
  return systemQuery<{ slug: string; name: string }>(
    `select i.slug, i.name from institutions i
       join memberships m on m.institution_id = i.id and m.user_id = $1 and m.status='active'
      where i.created_by = $1 and i.setup_completed_at is null order by i.created_at desc`,
    [userId],
  );
}

const settingsSchema = z.object({
  name: z.string().trim().min(2, "v.required").max(120).optional(),
  timezone: z.string().refine(isValidTimezone, "v.timezone").optional(),
  language: z.enum(["en", "km"]).optional(),
  country: z.string().trim().min(2).max(60).optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "v.currency").optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "v.color")
    .nullable()
    .optional(),
  logoUrl: z
    .string()
    .trim()
    .max(300_000)
    .refine((s) => s === "" || /^data:image\/(png|jpeg|webp);base64,/.test(s) || /^https:\/\//.test(s), "v.logo")
    .nullable()
    .optional(),
  labels: z.partialRecord(z.enum([...LABEL_KEYS, ...LIST_KEYS]), z.string().trim().max(40)).optional(),
  modules: z.partialRecord(z.enum(MODULES), z.boolean()).optional(),
  workingDays: z.array(z.number().int().min(1).max(7)).min(1, "v.workingDays").optional(),
});

export async function updateInstitutionSettings(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "institution.manage");
  const r = settingsSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  const labels = d.labels
    ? Object.fromEntries(Object.entries(d.labels).filter(([, v]) => v && v.length > 0))
    : undefined;
  // Turning a module off is always possible; turning on needs a plan that includes it.
  if (d.modules && MODULES.some((m) => d.modules![m] && ctx.institution.modules[m] === false && !planIncludes(ctx.plan.modules, m))) throw forbidden("error.planModule");
  await ctxTx(ctx, async (tx) => {
    await tx.query(
      `update institutions set
         name = coalesce($2, name), timezone = coalesce($3, timezone), language = coalesce($4, language),
         country = coalesce($5, country), currency = coalesce($6, currency),
         accent_color = case when $7::boolean then $8 else accent_color end,
         logo_url = case when $9::boolean then nullif($10, '') else logo_url end,
         labels = coalesce($11::jsonb, labels), modules = coalesce(modules || $12::jsonb, modules),
         working_days = coalesce($13::int[], working_days)
       where id = $1`,
      [
        ctx.institution.id,
        d.name ?? null,
        d.timezone ?? null,
        d.language ?? null,
        d.country ?? null,
        d.currency ?? null,
        d.accentColor !== undefined,
        d.accentColor ?? null,
        d.logoUrl !== undefined,
        d.logoUrl ?? null,
        labels ? JSON.stringify(labels) : null,
        d.modules ? JSON.stringify(d.modules) : null,
        d.workingDays ?? null,
      ],
    );
    await audit(tx, ctx.institution.id, "institution.settings_updated", "institution", ctx.institution.id, {
      fields: Object.keys(d),
    });
  });
}

export async function markSetupStep(ctx: WorkspaceCtx, step: SetupStep, done = true) {
  assertCan(ctx, "institution.manage");
  await ctxTx(ctx, (tx) =>
    tx.query("update institutions set setup = setup || jsonb_build_object($2::text, $3::boolean) where id=$1", [
      ctx.institution.id,
      step,
      done,
    ]),
  );
}

export async function completeSetup(ctx: WorkspaceCtx) {
  assertCan(ctx, "institution.manage");
  await ctxTx(ctx, async (tx) => {
    await tx.query("update institutions set setup_completed_at = coalesce(setup_completed_at, now()) where id=$1", [
      ctx.institution.id,
    ]);
    await audit(tx, ctx.institution.id, "institution.setup_completed", "institution", ctx.institution.id, {});
  });
}

export interface SetupChecklist {
  details: boolean;
  structure: boolean;
  calendar: boolean;
  classes: boolean;
  educator: boolean;
  people: boolean;
  invited: boolean;
}

/** Real progress computed from the data, not only from wizard clicks. */
export async function setupChecklist(ctx: WorkspaceCtx): Promise<SetupChecklist> {
  return ctxTx(ctx, async (tx) => {
    const c = await one<{ periods: number; sections: number; teachers: number; students: number; invites: number; staff: number }>(
      tx,
      `select (select count(*)::int from academic_periods) as periods,
              (select count(*)::int from sections where archived_at is null) as sections,
              (select count(*)::int from teaching_assignments where end_date is null) as teachers,
              (select count(*)::int from student_profiles where status='active') as students,
              (select count(*)::int from invitations where revoked_at is null) as invites,
              (select count(*)::int from memberships) as staff`,
    );
    const s = ctx.institution.setup as Record<string, boolean>;
    return {
      details: true,
      structure: !!s.structure,
      calendar: (c?.periods ?? 0) > 0,
      classes: (c?.sections ?? 0) > 0,
      educator: (c?.teachers ?? 0) > 0,
      people: (c?.students ?? 0) > 0,
      invited: (c?.invites ?? 0) > 0 || (c?.staff ?? 0) > 1,
    };
  });
}

export async function getInstitution(ctx: WorkspaceCtx): Promise<InstitutionRow> {
  const r = await ctxTx(ctx, (tx) => one<InstitutionRow>(tx, `select ${INSTITUTION_COLUMNS} from institutions where id=$1`, [ctx.institution.id]));
  return r!;
}

// ───────────── Ownership ─────────────

/**
 * Transfer ownership to another active member with a verified account. The successor receives the
 * owner grant first; the current owner keeps theirs unless keepOwnRole is false.
 */
export async function transferOwnership(ctx: WorkspaceCtx, successorMembershipId: string, keepOwnRole: boolean) {
  assertCan(ctx, "ownership.manage");
  if (!ctx.roles.has("owner")) throw forbidden();
  await ctxTx(ctx, async (tx) => {
    const succ = await one<{ id: string; verified: boolean }>(
      tx,
      `select m.id, (u.email_verified_at is not null) as verified from memberships m join users u on u.id = m.user_id
        where m.id=$1 and m.status='active'`,
      [successorMembershipId],
    );
    if (!succ) throw new AppError("not_found", "error.notFound");
    if (!succ.verified) throw conflict("error.successorUnverified");
    if (succ.id === ctx.membershipId) throw invalid({ successor: "v.notYourself" });
    await tx.query(
      `insert into role_grants (institution_id, membership_id, role, source, granted_by)
       select $1, $2, 'owner', 'manual', $3
        where not exists (select 1 from role_grants where membership_id=$2 and role='owner' and revoked_at is null)`,
      [ctx.institution.id, succ.id, ctx.user.id],
    );
    if (!keepOwnRole) {
      await tx.query(
        "update role_grants set revoked_at=now(), revoked_by=$2 where membership_id=$1 and role='owner' and revoked_at is null",
        [ctx.membershipId, ctx.user.id],
      );
    }
    await audit(tx, ctx.institution.id, "ownership.transferred", "membership", succ.id, { keepOwnRole });
  });
}

export async function countActiveOwners(tx: Parameters<Parameters<typeof ctxTx>[1]>[0]): Promise<number> {
  const r = await many<{ n: number }>(
    tx,
    `select count(distinct g.membership_id)::int as n from role_grants g join memberships m on m.id = g.membership_id
      where g.role='owner' and g.revoked_at is null and m.status='active'`,
  );
  return r[0]?.n ?? 0;
}
