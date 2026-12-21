import { z } from "zod";
import { many, one } from "../db";
import { AppError, invalid, zodFields, conflict, forbidden } from "../errors";
import { ROLES, canGrantRole, type Role } from "@/lib/permissions";
import { assertCan, ctxTx, type WorkspaceCtx } from "../access/context";
import { audit } from "./audit";
import { countActiveOwners } from "./institutions";

export interface MemberRow {
  membership_id: string;
  person_id: string;
  display_name: string;
  email: string;
  status: string;
  grants: { id: string; role: Role; campus_id: string | null; campus_name: string | null; source: string }[];
}

export async function listMembers(ctx: WorkspaceCtx): Promise<MemberRow[]> {
  assertCan(ctx, "members.view");
  return ctxTx(ctx, (tx) =>
    many<MemberRow>(
      tx,
      `select m.id as membership_id, m.person_id, p.display_name, u.email, m.status,
              coalesce(json_agg(json_build_object('id', g.id, 'role', g.role, 'campus_id', g.campus_id, 'campus_name', c.name, 'source', g.source)
                       order by g.created_at) filter (where g.id is not null), '[]') as grants
         from memberships m
         join people p on p.id = m.person_id
         join users u on u.id = m.user_id
         left join role_grants g on g.membership_id = m.id and g.revoked_at is null
         left join campuses c on c.id = g.campus_id
        group by m.id, p.display_name, u.email
        order by m.status, p.display_name`,
    ),
  );
}

const grantSchema = z.object({
  membershipId: z.string().uuid(),
  role: z.enum(ROLES),
  campusId: z.string().uuid().nullable(),
});

export async function grantRole(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "members.manage");
  const r = grantSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  if (!canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, d.role, d.campusId)) {
    throw new AppError("forbidden", "error.cannotGrantRole");
  }
  if (d.role === "student" || d.role === "guardian") {
    // Student and guardian access follow from verified records, not from a manual grant.
    throw new AppError("validation", "error.roleNeedsRecord");
  }
  await ctxTx(ctx, async (tx) => {
    const m = await one(tx, "select 1 from memberships where id=$1 and status='active'", [d.membershipId]);
    if (!m) throw new AppError("not_found", "error.notFound");
    if (d.campusId && !(await one(tx, "select 1 from campuses where id=$1", [d.campusId]))) throw invalid({ campusId: "v.invalid" });
    const exists = await one(
      tx,
      `select 1 from role_grants where membership_id=$1 and role=$2 and revoked_at is null
         and coalesce(campus_id,'00000000-0000-0000-0000-000000000000'::uuid) = coalesce($3::uuid,'00000000-0000-0000-0000-000000000000'::uuid)`,
      [d.membershipId, d.role, d.campusId],
    );
    if (exists) throw conflict("error.grantExists");
    const g = await one<{ id: string }>(
      tx,
      "insert into role_grants (institution_id, membership_id, role, campus_id, source, granted_by) values ($1,$2,$3,$4,'manual',$5) returning id",
      [ctx.institution.id, d.membershipId, d.role, d.campusId, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "role.granted", "membership", d.membershipId, { role: d.role, campusId: d.campusId, grantId: g!.id });
  });
}

export async function revokeGrant(ctx: WorkspaceCtx, grantId: string) {
  assertCan(ctx, "members.manage");
  await ctxTx(ctx, async (tx) => {
    const g = await one<{ id: string; role: Role; membership_id: string; campus_id: string | null }>(
      tx,
      "select id, role, membership_id, campus_id from role_grants where id=$1 and revoked_at is null for update",
      [grantId],
    );
    if (!g) throw new AppError("not_found", "error.notFound");
    if (!canGrantRole({ roles: ctx.grants.map((x) => ({ role: x.role, campusId: x.campusId })) }, g.role, g.campus_id)) {
      throw new AppError("forbidden", "error.cannotGrantRole");
    }
    if (g.role === "owner") {
      if (!ctx.roles.has("owner")) throw forbidden();
      // The last owner cannot be removed: ownership must be transferred to a verified successor first.
      if ((await countActiveOwners(tx)) <= 1) throw conflict("error.lastOwner");
    }
    await tx.query("update role_grants set revoked_at=now(), revoked_by=$2 where id=$1", [grantId, ctx.user.id]);
    await audit(tx, ctx.institution.id, "role.revoked", "membership", g.membership_id, { role: g.role, grantId });
  });
}

/** End a membership entirely (all grants). Guarded by the last-owner rule. */
export async function endMembership(ctx: WorkspaceCtx, membershipId: string) {
  assertCan(ctx, "members.manage");
  await ctxTx(ctx, async (tx) => {
    const isOwner = await one(
      tx,
      "select 1 from role_grants where membership_id=$1 and role='owner' and revoked_at is null",
      [membershipId],
    );
    if (isOwner) {
      if (!ctx.roles.has("owner")) throw forbidden();
      if ((await countActiveOwners(tx)) <= 1) throw conflict("error.lastOwner");
    }
    await tx.query("update role_grants set revoked_at=now(), revoked_by=$2 where membership_id=$1 and revoked_at is null", [
      membershipId,
      ctx.user.id,
    ]);
    await tx.query("update memberships set status='ended', ended_at=now() where id=$1", [membershipId]);
    await audit(tx, ctx.institution.id, "membership.ended", "membership", membershipId, {});
  });
}

export interface AuditRow {
  id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown>;
  actor_name: string | null;
  created_at: Date;
}

export async function listAudit(ctx: WorkspaceCtx, opts: { targetId?: string; limit?: number; offset?: number } = {}) {
  assertCan(ctx, "audit.view");
  return ctxTx(ctx, (tx) =>
    many<AuditRow>(
      tx,
      `select a.id, a.action, a.target_type, a.target_id, a.details, u.display_name as actor_name, a.created_at
         from audit_events a left join users u on u.id = a.actor_user_id
        where ($1::uuid is null or a.target_id = $1)
        order by a.created_at desc limit $2 offset $3`,
      [opts.targetId ?? null, Math.min(opts.limit ?? 50, 200), opts.offset ?? 0],
    ),
  );
}
