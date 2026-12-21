// In-app announcements. Recipients are resolved on the server at publish time; recipients never
// see who else received an announcement.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { invalid, notFound, zodFields, forbidden } from "../errors";
import { assertCan, assertModule, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { ROLES } from "@/lib/permissions";
import { audit } from "./audit";

export async function unreadCount(ctx: WorkspaceCtx): Promise<number> {
  const r = await ctxTx(ctx, (tx) => one<{ n: number }>(tx, "select count(*)::int as n from inbox_items where user_id=$1 and read_at is null", [ctx.user.id]));
  return r?.n ?? 0;
}

export const audienceSchema = z.object({
  campusIds: z.array(z.string().uuid()).default([]),
  sectionIds: z.array(z.string().uuid()).default([]),
  roles: z.array(z.enum(ROLES)).default([]),
});
export type Audience = z.infer<typeof audienceSchema>;

/** User ids in the audience. Sections > campuses > whole institution; roles narrow further. */
async function resolveRecipients(tx: Queryable, ctx: WorkspaceCtx, a: Audience): Promise<string[]> {
  const scope = campusScope(ctx, "announcements.publish");
  // A campus-scoped publisher can only address their campuses.
  const campusIds = a.campusIds.length ? a.campusIds : scope ?? [];
  if (scope && campusIds.some((c) => !scope.includes(c))) throw forbidden();
  if (a.sectionIds.length) {
    const secs = await many<{ campus_id: string }>(tx, "select campus_id from sections where id = any($1::uuid[])", [a.sectionIds]);
    if (secs.length !== a.sectionIds.length) throw invalid({ sectionIds: "v.invalid" });
    if (secs.some((s) => !inCampusScope(ctx, "announcements.publish", s.campus_id))) throw forbidden();
  }
  const roles = a.roles.length ? a.roles : [...ROLES];
  const rows = await many<{ user_id: string }>(
    tx,
    `with active_members as (
        select m.id, m.user_id, m.person_id from memberships m where m.status='active'
     ), grants as (
        select g.membership_id, g.role, g.campus_id from role_grants g where g.revoked_at is null and g.role = any($3::text[])
     ), usable_links as (
        -- Same rules as the access context: verified, not revoked or expired, announcements allowed,
        -- and adult learners must have authorised the guardian.
        select gl.id from guardian_links gl join people p on p.id=gl.student_person_id
         where gl.revoked_at is null and gl.verified_at is not null and gl.can_view_announcements
           and (gl.expires_at is null or gl.expires_at > now())
           and (p.birth_date is null or p.birth_date > ($4::date - interval '18 years') or gl.student_authorized_at is not null)
     ), section_people as (
        select e.person_id, 'student' as role from enrollments e where e.section_id = any($1::uuid[]) and e.start_date <= $4 and (e.end_date is null or e.end_date >= $4)
        union select ta.person_id, 'teacher' from teaching_assignments ta where ta.section_id = any($1::uuid[]) and ta.start_date <= $4 and (ta.end_date is null or ta.end_date >= $4)
        union select gl.guardian_person_id, 'guardian' from guardian_links gl join enrollments e on e.person_id=gl.student_person_id
              where e.section_id = any($1::uuid[]) and e.start_date <= $4 and (e.end_date is null or e.end_date >= $4)
                and gl.id in (select id from usable_links)
     ), campus_people as (
        select sp.person_id, 'student' as role from student_profiles sp where sp.status='active' and sp.campus_id = any($2::uuid[])
        union select gl.guardian_person_id, 'guardian' from guardian_links gl join student_profiles sp on sp.person_id=gl.student_person_id
              where sp.campus_id = any($2::uuid[]) and sp.status='active' and gl.id in (select id from usable_links)
        union select ec.person_id, null from employee_campuses ec join employee_profiles ep on ep.person_id=ec.person_id and ep.status='active' where ec.campus_id = any($2::uuid[])
     )
     select distinct am.user_id from active_members am join grants g on g.membership_id = am.id
      where case
        when cardinality($1::uuid[]) > 0 then exists (select 1 from section_people x where x.person_id=am.person_id and x.role=g.role)
        when cardinality($2::uuid[]) > 0 then (g.campus_id = any($2::uuid[]))
             or (g.role not in ('student','guardian') and g.campus_id is null and exists (select 1 from campus_people x where x.person_id=am.person_id and x.role is null))
             or exists (select 1 from campus_people x where x.person_id=am.person_id and x.role=g.role)
        else true end`,
    [a.sectionIds, a.sectionIds.length ? [] : campusIds, roles, ctx.today],
  );
  return rows.map((r) => r.user_id);
}

export async function previewAudience(ctx: WorkspaceCtx, input: unknown): Promise<{ count: number }> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  const r = audienceSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const ids = await ctxTx(ctx, (tx) => resolveRecipients(tx, ctx, r.data));
  return { count: ids.length };
}

const publishSchema = z.object({
  title: z.string().trim().min(1, "v.required").max(160),
  body: z.string().trim().min(1, "v.required").max(5000),
  audience: audienceSchema,
  publishKey: z.string().min(8).max(100),
});

/** Publish once (idempotent per publishKey) and fan out inbox items. */
export async function publishAnnouncement(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; recipients: number }> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  const r = publishSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  return ctxTx(ctx, async (tx) => {
    const prior = await one<{ id: string; recipient_count: number }>(tx, "select id, recipient_count from announcements where publish_key=$1", [d.publishKey]);
    if (prior) return { id: prior.id, recipients: prior.recipient_count };
    const users = await resolveRecipients(tx, ctx, d.audience);
    // Store the audience as it was applied: sections take precedence over campuses, and a
    // campus-scoped publisher's "everyone" means their own campuses.
    const scope = campusScope(ctx, "announcements.publish");
    const applied: Audience = {
      ...d.audience,
      campusIds: d.audience.sectionIds.length ? [] : d.audience.campusIds.length ? d.audience.campusIds : (scope ?? []),
    };
    const a = await one<{ id: string }>(
      tx,
      "insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key) values ($1,$2,$3,$4,$5,$6,now(),$7) returning id",
      [ctx.institution.id, d.title, d.body, JSON.stringify(applied), users.length, ctx.user.id, d.publishKey],
    );
    if (users.length)
      await tx.query("insert into inbox_items (institution_id, announcement_id, user_id) select $1, $2, unnest($3::uuid[]) on conflict do nothing", [ctx.institution.id, a!.id, users]);
    await audit(tx, ctx.institution.id, "announcement.published", "announcement", a!.id, { recipients: users.length });
    return { id: a!.id, recipients: users.length };
  });
}

export interface InboxItem {
  id: string;
  announcement_id: string;
  title: string;
  body: string;
  author: string | null;
  published_at: Date;
  read_at: Date | null;
}

/** The signed-in user's dated inbox. Contains only the announcement, never other recipients. */
export async function listInbox(ctx: WorkspaceCtx): Promise<InboxItem[]> {
  return ctxTx(ctx, (tx) =>
    many<InboxItem>(
      tx,
      `select i.id, a.id as announcement_id, a.title, a.body, u.display_name as author, a.published_at, i.read_at
         from inbox_items i join announcements a on a.id=i.announcement_id left join users u on u.id=a.created_by
        where i.user_id=$1 order by a.published_at desc limit 200`,
      [ctx.user.id],
    ),
  );
}

export async function markRead(ctx: WorkspaceCtx, itemId: string) {
  await ctxTx(ctx, async (tx) => {
    const r = await one(tx, "update inbox_items set read_at=coalesce(read_at, now()) where id=$1 and user_id=$2 returning id", [itemId, ctx.user.id]);
    if (!r) throw notFound();
  });
}

/** Mark every unread inbox item of the signed-in user as read. */
export async function markAllRead(ctx: WorkspaceCtx): Promise<{ updated: number }> {
  return ctxTx(ctx, async (tx) => {
    const rows = await many(tx, "update inbox_items set read_at=now() where user_id=$1 and read_at is null returning id", [ctx.user.id]);
    return { updated: rows.length };
  });
}

export interface PublishedAnnouncement {
  id: string;
  title: string;
  body: string;
  audience: Audience;
  recipient_count: number;
  published_at: Date;
  author: string | null;
  read_count: number;
  /** Names of the audience groups (campuses, sections, roles) — never the recipients. */
  audienceLabels: { campuses: string[]; sections: string[]; roles: Audience["roles"] };
}

export async function listPublished(ctx: WorkspaceCtx): Promise<PublishedAnnouncement[]> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  return ctxTx(ctx, async (tx) => {
    const rows = await many<Omit<PublishedAnnouncement, "audienceLabels">>(
      tx,
      `select a.id, a.title, a.body, a.audience, a.recipient_count, a.published_at, u.display_name as author,
              (select count(*)::int from inbox_items i where i.announcement_id=a.id and i.read_at is not null) as read_count
         from announcements a left join users u on u.id=a.created_by order by a.published_at desc limit 100`,
    );
    const campusIds = [...new Set(rows.flatMap((r) => r.audience?.campusIds ?? []))];
    const sectionIds = [...new Set(rows.flatMap((r) => r.audience?.sectionIds ?? []))];
    const names = new Map<string, string>();
    if (campusIds.length)
      for (const c of await many<{ id: string; name: string }>(tx, "select id, name from campuses where id = any($1::uuid[])", [campusIds])) names.set(c.id, c.name);
    if (sectionIds.length)
      for (const c of await many<{ id: string; name: string }>(tx, "select id, name from sections where id = any($1::uuid[])", [sectionIds])) names.set(c.id, c.name);
    return rows.map((r) => ({
      ...r,
      audienceLabels: {
        campuses: (r.audience?.campusIds ?? []).map((id) => names.get(id) ?? "?"),
        sections: (r.audience?.sectionIds ?? []).map((id) => names.get(id) ?? "?"),
        roles: r.audience?.roles ?? [],
      },
    }));
  });
}
