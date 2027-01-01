import { z } from "zod";
import { systemTx, one, many } from "../db";
import { AppError, invalid, zodFields, forbidden, conflict } from "../errors";
import { ROLES, canGrantRole, EMPLOYMENT_ROLES, type Role } from "@/lib/permissions";
import { assertCan, ctxTx, type WorkspaceCtx } from "../access/context";
import { newToken, hashToken } from "../auth/password";
import { sendMail, appUrl } from "../auth/mail";
import { rateLimit } from "../auth/rate-limit";
import { audit } from "./audit";
import type { UserRow } from "./accounts";
import { emailSchema } from "./accounts";

export const INVITE_DAYS = 7;

const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(ROLES),
  campusId: z.string().uuid().nullable().optional(),
  personId: z.string().uuid().nullable().optional(),
});

export interface InvitationRow {
  id: string;
  email: string;
  role: Role;
  campus_id: string | null;
  campus_name: string | null;
  person_id: string | null;
  invited_by_name: string | null;
  expires_at: Date;
  accepted_at: Date | null;
  revoked_at: Date | null;
  replaced_by: string | null;
  created_at: Date;
  status: "pending" | "accepted" | "revoked" | "expired";
}

const INVITES_PER_DAY = 500;
/** Without the signs that mail programs turn into links: anyone can name an institution. */
const nameForMail = (name: string) => name.replace(/[^\p{L}\p{M}\p{N}\u200b'’()&-]+/gu, " ").trim().slice(0, 100);

export async function createInvitation(
  ctx: WorkspaceCtx,
  input: unknown,
): Promise<{ id: string; link: string }> {
  assertCan(ctx, "invitations.manage");
  const r = inviteSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  const campusId = d.campusId ?? null;
  // Prevent users from granting powers they do not hold.
  if (!canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, d.role, campusId)) {
    throw new AppError("forbidden", "error.cannotGrantRole");
  }
  // Each invitation is an email to an address that somebody typed.
  await rateLimit(`invite:${ctx.user.id}`, INVITES_PER_DAY, 86_400);
  const token = newToken();
  const id = await ctxTx(ctx, async (tx) => {
    if (campusId && !(await one(tx, "select 1 from campuses where id=$1", [campusId]))) throw invalid({ campusId: "v.invalid" });
    if (d.personId && !(await one(tx, "select 1 from people where id=$1", [d.personId]))) throw invalid({ personId: "v.invalid" });
    const row = await one<{ id: string }>(
      tx,
      `insert into invitations (institution_id, email, role, campus_id, person_id, token_hash, invited_by, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(days => $8)) returning id`,
      [ctx.institution.id, d.email, d.role, campusId, d.personId ?? null, hashToken(token), ctx.user.id, INVITE_DAYS],
    );
    await audit(tx, ctx.institution.id, "invitation.created", "invitation", row!.id, { role: d.role, campusId });
    return row!.id;
  });
  const link = appUrl(`/invite/${token}`);
  await sendMail(d.email, "mail.invite.subject", "mail.invite.body", link, { params: { institution: nameForMail(ctx.institution.name) }, locale: ctx.institution.language });
  return { id, link };
}

export async function listInvitations(ctx: WorkspaceCtx): Promise<InvitationRow[]> {
  assertCan(ctx, "invitations.manage");
  return ctxTx(ctx, (tx) =>
    many<InvitationRow>(
      tx,
      `select i.id, i.email, i.role, i.campus_id, c.name as campus_name, i.person_id, u.display_name as invited_by_name,
              i.expires_at, i.accepted_at, i.revoked_at, i.replaced_by, i.created_at,
              case when i.accepted_at is not null then 'accepted'
                   when i.revoked_at is not null then 'revoked'
                   when i.expires_at <= now() then 'expired' else 'pending' end as status
         from invitations i
         left join campuses c on c.id = i.campus_id
         left join users u on u.id = i.invited_by
        order by i.created_at desc limit 200`,
    ),
  );
}

export async function revokeInvitation(ctx: WorkspaceCtx, invitationId: string) {
  assertCan(ctx, "invitations.manage");
  await ctxTx(ctx, async (tx) => {
    const inv = await one<{ id: string; accepted_at: Date | null }>(
      tx,
      "select id, accepted_at from invitations where id=$1 for update",
      [invitationId],
    );
    if (!inv) throw new AppError("not_found", "error.notFound");
    if (inv.accepted_at) throw conflict("error.inviteAlreadyAccepted");
    await tx.query("update invitations set revoked_at=coalesce(revoked_at, now()), revoked_by=$2 where id=$1", [
      invitationId,
      ctx.user.id,
    ]);
    await audit(tx, ctx.institution.id, "invitation.revoked", "invitation", invitationId, {});
  });
}

/** Revoke the old invitation and issue a replacement with the same account, role and scope. */
export async function resendInvitation(ctx: WorkspaceCtx, invitationId: string) {
  assertCan(ctx, "invitations.manage");
  const old = await ctxTx(ctx, (tx) =>
    one<{ email: string; role: Role; campus_id: string | null; person_id: string | null; accepted_at: Date | null }>(
      tx,
      "select email, role, campus_id, person_id, accepted_at from invitations where id=$1",
      [invitationId],
    ),
  );
  if (!old) throw new AppError("not_found", "error.notFound");
  if (old.accepted_at) throw conflict("error.inviteAlreadyAccepted");
  const created = await createInvitation(ctx, {
    email: old.email,
    role: old.role,
    campusId: old.campus_id,
    personId: old.person_id,
  });
  await ctxTx(ctx, (tx) =>
    tx.query("update invitations set revoked_at=coalesce(revoked_at, now()), revoked_by=$2, replaced_by=$3 where id=$1", [
      invitationId,
      ctx.user.id,
      created.id,
    ]),
  );
  return created;
}

export type InvitationPreview =
  | { state: "invalid" }
  | {
      state: "pending" | "accepted" | "revoked" | "expired";
      institution: { name: string; slug: string; type: string; logo_url: string | null; accent_color: string | null; is_demo: boolean; timezone: string; verified_at: Date | null };
      role: Role;
      email: string;
    };

/** Public preview for the /invite page. Reveals nothing unless the caller holds the token. */
export async function previewInvitation(token: string): Promise<InvitationPreview> {
  return systemTx(async (tx) => {
    const r = await one<{
      email: string;
      role: Role;
      name: string;
      slug: string;
      type: string;
      logo_url: string | null;
      accent_color: string | null;
      is_demo: boolean;
      timezone: string;
      verified_at: Date | null;
      accepted_at: Date | null;
      revoked_at: Date | null;
      expired: boolean;
    }>(
      tx,
      `select i.email, i.role, inst.name, inst.slug, inst.type, inst.logo_url, inst.accent_color, inst.is_demo, inst.timezone, institution_verified_at(inst.id) as verified_at, i.accepted_at, i.revoked_at, (i.expires_at <= now()) as expired
         from invitations i join institutions inst on inst.id = i.institution_id where i.token_hash=$1`,
      [hashToken(token)],
    );
    if (!r) return { state: "invalid" as const };
    const state = r.accepted_at ? "accepted" : r.revoked_at ? "revoked" : r.expired ? "expired" : "pending";
    const { name, slug, type, logo_url, accent_color, is_demo, timezone, verified_at } = r;
    return { state, institution: { name, slug, type, logo_url, accent_color, is_demo, timezone, verified_at }, role: r.role, email: r.email };
  });
}

/**
 * Accept an invitation. It works once, only before expiry, only if not revoked, and only for the
 * signed-in account whose verified email matches the invitation.
 */
export async function acceptInvitation(user: UserRow, token: string): Promise<{ slug: string }> {
  if (!user.email_verified_at) throw new AppError("unverified", "error.verifyFirst");
  return systemTx(async (tx) => {
    const inv = await one<{
      id: string;
      institution_id: string;
      email: string;
      role: Role;
      campus_id: string | null;
      person_id: string | null;
      accepted_at: Date | null;
      revoked_at: Date | null;
      expired: boolean;
      slug: string;
      status: string;
    }>(
      tx,
      `select i.id, i.institution_id, i.email, i.role, i.campus_id, i.person_id, i.accepted_at, i.revoked_at,
              (i.expires_at <= now()) as expired, inst.slug, inst.status
         from invitations i join institutions inst on inst.id = i.institution_id
        where i.token_hash=$1 for update of i`,
      [hashToken(token)],
    );
    if (!inv) throw new AppError("not_found", "error.inviteInvalid");
    if (inv.revoked_at) throw new AppError("forbidden", "error.inviteRevoked");
    if (inv.accepted_at) throw new AppError("conflict", "error.inviteUsed");
    if (inv.expired) throw new AppError("forbidden", "error.inviteExpired");
    if (inv.status !== "active") throw forbidden();
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) throw new AppError("forbidden", "error.inviteWrongAccount");
    const instId = inv.institution_id;

    // Resolve the local person: the person named in the invitation, the user's existing person
    // record in this institution, or a new one. Never guess from names or email domains.
    let membership = await one<{ id: string; person_id: string; status: string }>(
      tx,
      "select id, person_id, status from memberships where institution_id=$1 and user_id=$2",
      [instId, user.id],
    );
    let personId = membership?.person_id ?? null;
    if (inv.person_id) {
      const p = await one<{ id: string; user_id: string | null }>(
        tx,
        "select id, user_id from people where institution_id=$1 and id=$2 for update",
        [instId, inv.person_id],
      );
      if (!p) throw new AppError("not_found", "error.inviteInvalid");
      if (p.user_id && p.user_id !== user.id) throw new AppError("conflict", "error.personLinkedElsewhere");
      if (personId && personId !== p.id) throw new AppError("conflict", "error.personLinkedElsewhere");
      if (!p.user_id) await tx.query("update people set user_id=$3, updated_at=now() where institution_id=$1 and id=$2", [instId, p.id, user.id]);
      personId = p.id;
    }
    if (!personId) {
      const p = await one<{ id: string }>(
        tx,
        "insert into people (institution_id, display_name, email, user_id) values ($1,$2,$3,$4) returning id",
        [instId, user.display_name, user.email, user.id],
      );
      personId = p!.id;
    }
    if (!membership) {
      membership = await one<{ id: string; person_id: string; status: string }>(
        tx,
        "insert into memberships (institution_id, user_id, person_id) values ($1,$2,$3) returning id, person_id, status",
        [instId, user.id, personId],
      );
    } else if (membership.status !== "active") {
      await tx.query("update memberships set status='active', ended_at=null where id=$1", [membership.id]);
    }
    const isEmployee = !!(await one(
      tx,
      "select 1 from employee_profiles where institution_id=$1 and person_id=$2 and status='active'",
      [instId, personId],
    ));
    const source = EMPLOYMENT_ROLES.includes(inv.role) && isEmployee ? "employment" : "invitation";
    await tx.query(
      `insert into role_grants (institution_id, membership_id, role, campus_id, source, granted_by)
       select $1,$2,$3,$4,$5,$6
        where not exists (select 1 from role_grants where membership_id=$2 and role=$3
                           and coalesce(campus_id,'00000000-0000-0000-0000-000000000000'::uuid) = coalesce($4::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
                           and revoked_at is null)`,
      [instId, membership!.id, inv.role, inv.campus_id, source, user.id],
    );
    await tx.query("update invitations set accepted_at=now(), accepted_by=$2 where id=$1", [inv.id, user.id]);
    await audit(tx, instId, "invitation.accepted", "invitation", inv.id, { role: inv.role }, user.id);
    return { slug: inv.slug };
  });
}
