// In-app announcements. Recipients are resolved on the server at publish time; recipients never
// see who else received an announcement.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { invalid, notFound, zodFields, forbidden } from "../errors";
import { withFiles } from "../files";
import { assertCan, assertModule, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { ROLES, type Permission } from "@/lib/permissions";
import { createT, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { audit } from "./audit";
import { noticeNews } from "./auto-notices";
import { readPhotos, type PhotoInput } from "./feed";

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

/**
 * The audience as it applies to this publisher, or a refusal. Sections take precedence over
 * campuses, and "everyone" from a campus-scoped publisher means their own campuses.
 */
export async function applyAudienceScope(tx: Queryable, ctx: WorkspaceCtx, a: Audience, permission: Permission): Promise<Audience> {
  const scope = campusScope(ctx, permission);
  const campusIds = a.campusIds.length ? a.campusIds : scope ?? [];
  if (scope && campusIds.some((c) => !scope.includes(c))) throw forbidden();
  if (a.sectionIds.length) {
    const secs = await many<{ campus_id: string }>(tx, "select campus_id from sections where id = any($1::uuid[])", [a.sectionIds]);
    if (secs.length !== a.sectionIds.length) throw invalid({ sectionIds: "v.invalid" });
    if (secs.some((s) => !inCampusScope(ctx, permission, s.campus_id))) throw forbidden();
  }
  return { campusIds: a.sectionIds.length ? [] : campusIds, sectionIds: a.sectionIds, roles: a.roles };
}

/**
 * Accounts in an audience today. Sections > campuses > whole institution; roles narrow further.
 * `onlyUserId` answers "is this person in the audience?" cheaply. Does NOT check the publisher:
 * call applyAudienceScope first when someone is choosing an audience.
 */
export async function audienceUserIds(tx: Queryable, a: Audience, today: string, onlyUserId: string | null = null): Promise<string[]> {
  const roles = a.roles.length ? a.roles : [...ROLES];
  const rows = await many<{ user_id: string }>(
    tx,
    `with active_members as (
        select m.id, m.user_id, m.person_id from memberships m where m.status='active' and ($5::uuid is null or m.user_id=$5)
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
    [a.sectionIds, a.sectionIds.length ? [] : a.campusIds, roles, today, onlyUserId],
  );
  return rows.map((r) => r.user_id);
}

export async function previewAudience(ctx: WorkspaceCtx, input: unknown): Promise<{ count: number }> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  const r = audienceSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const ids = await ctxTx(ctx, async (tx) => audienceUserIds(tx, await applyAudienceScope(tx, ctx, r.data, "announcements.publish"), ctx.today));
  return { count: ids.length };
}

const publishSchema = z.object({
  title: z.string().trim().min(1, "v.required").max(160),
  body: z.string().trim().min(1, "v.required").max(5000),
  audience: audienceSchema,
  publishKey: z.string().min(8).max(100),
});

/** Publish once (idempotent per publishKey) and fan out inbox items. */
export async function publishAnnouncement(ctx: WorkspaceCtx, input: unknown, photos: PhotoInput[] = []): Promise<{ id: string; recipients: number }> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  const r = publishSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  const pictures = readPhotos(photos);
  return withFiles(ctx.institution.id, pictures.map((p) => p.data), (stored) => ctxTx(ctx, async (tx) => {
    const prior = await one<{ id: string; recipient_count: number }>(tx, "select id, recipient_count from announcements where publish_key=$1", [d.publishKey]);
    if (prior) return { id: prior.id, recipients: prior.recipient_count };
    const applied = await applyAudienceScope(tx, ctx, d.audience, "announcements.publish");
    const users = await audienceUserIds(tx, applied, ctx.today);
    const a = await one<{ id: string }>(
      tx,
      "insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key) values ($1,$2,$3,$4,$5,$6,now(),$7) returning id",
      [ctx.institution.id, d.title, d.body, JSON.stringify(applied), users.length, ctx.user.id, d.publishKey],
    );
    // Whoever wrote it has read it.
    if (users.length)
      await tx.query("insert into inbox_items (institution_id, announcement_id, user_id, read_at) select $1, $2, u, case when u=$4 then now() end from unnest($3::uuid[]) u on conflict do nothing", [ctx.institution.id, a!.id, users, ctx.user.id]);
    for (const [i, p] of pictures.entries())
      await tx.query("insert into announcement_photos (institution_id, announcement_id, position, alt, width, height, data, file_key) values ($1,$2,$3,$4,$5,$6,$7,$8)", [ctx.institution.id, a!.id, i, p.alt, p.width, p.height, stored[i].data, stored[i].key]);
    await audit(tx, ctx.institution.id, "announcement.published", "announcement", a!.id, { recipients: users.length, photos: pictures.length });
    await noticeNews(tx, ctx, users, a!.id);
    return { id: a!.id, recipients: users.length };
  }));
}

export interface InboxItem {
  id: string;
  announcement_id: string;
  /** An announcement someone wrote, or a notice about something that happened. */
  kind: "announcement" | "notice";
  title: string;
  body: string;
  /** null for notices, which come from the institution. */
  author: string | null;
  published_at: Date;
  read_at: Date | null;
  /** Where a notice leads, inside the workspace ("/help/…"). */
  link_path: string | null;
}

/** The signed-in user's dated inbox. Contains only the announcement, never other recipients. */
export async function listInbox(ctx: WorkspaceCtx, locale?: Locale): Promise<InboxItem[]> {
  const rows = await ctxTx(ctx, (tx) =>
    many<InboxItem & { template_key: string | null; params: Record<string, string> }>(
      tx,
      `select i.id, a.id as announcement_id, a.kind, a.title, a.body, case when a.kind='notice' then null else u.display_name end as author,
              a.published_at, i.read_at, a.link_path, a.template_key, a.params
         from inbox_items i join announcements a on a.id=i.announcement_id left join users u on u.id=a.created_by
        where i.user_id=$1 order by a.published_at desc limit 200`,
      [ctx.user.id],
    ),
  );
  // Notices are shown in the reader's language; the stored text is the institution's language.
  const t = locale ? createT(messagesFor(locale)) : null;
  return rows.map(({ template_key, params, ...r }) => (t && template_key ? { ...r, title: t(`${template_key}.title`, params), body: t(`${template_key}.body`, params) } : r));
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
  photo_count: number;
  heart_count: number;
  /** Taken back by the institution: nobody sees it any more. */
  withdrawn_at: Date | null;
  can_remove: boolean;
  /** Names of the audience groups (campuses, sections, roles) — never the recipients. */
  audienceLabels: { campuses: string[]; sections: string[]; roles: Audience["roles"] };
}

export async function listPublished(ctx: WorkspaceCtx): Promise<PublishedAnnouncement[]> {
  assertModule(ctx, "announcements");
  assertCan(ctx, "announcements.publish");
  // Someone who publishes for some campuses sees their own posts, posts for everyone, and posts for those campuses.
  const scope = campusScope(ctx, "announcements.publish");
  return ctxTx(ctx, async (tx) => {
    const rows = await many<Omit<PublishedAnnouncement, "audienceLabels" | "can_remove"> & { created_by: string }>(
      tx,
      `select a.id, a.title, a.body, a.audience, a.recipient_count, a.published_at, a.withdrawn_at, a.created_by, u.display_name as author,
              (select count(*)::int from announcement_photos p where p.announcement_id=a.id) as photo_count,
              (select count(*)::int from announcement_hearts h where h.announcement_id=a.id) as heart_count,
              (select count(*)::int from inbox_items i where i.announcement_id=a.id and i.read_at is not null) as read_count
         from announcements a left join users u on u.id=a.created_by
        where a.kind='announcement' and ($1::uuid[] is null or a.created_by=$2
           or (coalesce(jsonb_array_length(a.audience->'campusIds'),0) = 0 and coalesce(jsonb_array_length(a.audience->'sectionIds'),0) = 0)
           or exists (select 1 from jsonb_array_elements_text(a.audience->'campusIds') c where c.value::uuid = any($1::uuid[]))
           or exists (select 1 from jsonb_array_elements_text(a.audience->'sectionIds') x join sections s on s.id=x.value::uuid where s.campus_id = any($1::uuid[])))
        order by a.published_at desc limit 100`,
      [scope, ctx.user.id],
    );
    const campusIds = [...new Set(rows.flatMap((r) => r.audience?.campusIds ?? []))];
    const sectionIds = [...new Set(rows.flatMap((r) => r.audience?.sectionIds ?? []))];
    const names = new Map<string, string>();
    if (campusIds.length)
      for (const c of await many<{ id: string; name: string }>(tx, "select id, name from campuses where id = any($1::uuid[])", [campusIds])) names.set(c.id, c.name);
    if (sectionIds.length)
      for (const c of await many<{ id: string; name: string }>(tx, "select id, name from sections where id = any($1::uuid[])", [sectionIds])) names.set(c.id, c.name);
    return rows.map(({ created_by, ...r }) => ({
      ...r,
      can_remove: !r.withdrawn_at && (created_by === ctx.user.id || campusScope(ctx, "announcements.publish") === null),
      audienceLabels: {
        campuses: (r.audience?.campusIds ?? []).map((id) => names.get(id) ?? "?"),
        sections: (r.audience?.sectionIds ?? []).map((id) => names.get(id) ?? "?"),
        roles: r.audience?.roles ?? [],
      },
    }));
  });
}
