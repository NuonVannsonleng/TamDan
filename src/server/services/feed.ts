// School news as posts. A post is an announcement; people see the ones sent to them and the ones they
// wrote. Hearts are counted, never named, and there are no comments.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { forbidden, invalid, notFound } from "../errors";
import { readStored, removeFiles } from "../files";
import { assertCan, can, ctxTx, type WorkspaceCtx } from "../access/context";
import { cleanJpeg } from "../jpeg";
import { audit } from "./audit";

export const MAX_PHOTOS = 4;
export const MAX_PHOTO_BYTES = 2_000_000; // matches the announcement_photos check
export const FEED_PAGE = 8;
const isUuid = (s: unknown): s is string => z.string().uuid().safeParse(s).success;

export interface FeedPost {
  id: string;
  title: string;
  body: string;
  author: string | null;
  published_at: Date;
  /** The reader's own copy, for marking it as read. Null for a post they wrote but didn't get. */
  inbox_id: string | null;
  unread: boolean;
  hearts: number;
  hearted: boolean;
  can_remove: boolean;
  photos: { id: string; width: number; height: number; alt: string | null }[];
}

/** Only posts the caller ($1) received or wrote, and that weren't taken back. */
const VISIBLE = `a.kind='announcement' and a.published_at is not null and a.withdrawn_at is null
  and (a.created_by=$1 or exists (select 1 from inbox_items v where v.announcement_id=a.id and v.user_id=$1))`;

/** Whoever wrote it, or someone who may publish to the whole institution. */
const mayRemove = (ctx: WorkspaceCtx, author: string) => can(ctx, "announcements.publish") && (author === ctx.user.id || ctx.scope.get("announcements.publish") === null);

export async function listFeed(ctx: WorkspaceCtx, before?: string | null): Promise<{ posts: FeedPost[]; more: boolean }> {
  if (before && !isUuid(before)) throw notFound();
  const rows = await ctxTx(ctx, (tx) =>
    many<Omit<FeedPost, "can_remove"> & { created_by: string }>(
      tx,
      `select a.id, a.title, a.body, a.created_by, u.display_name as author, a.published_at, i.id as inbox_id, (i.id is not null and i.read_at is null) as unread,
              (select count(*)::int from announcement_hearts h where h.announcement_id=a.id) as hearts,
              exists (select 1 from announcement_hearts h where h.announcement_id=a.id and h.user_id=$1) as hearted,
              coalesce((select json_agg(json_build_object('id', p.id, 'width', p.width, 'height', p.height, 'alt', p.alt) order by p.position)
                          from announcement_photos p where p.announcement_id=a.id), '[]') as photos
         from announcements a left join users u on u.id=a.created_by left join inbox_items i on i.announcement_id=a.id and i.user_id=$1
        where ${VISIBLE} and ($2::uuid is null or (a.published_at, a.id) < (select b.published_at, b.id from announcements b where b.id=$2))
        order by a.published_at desc, a.id desc limit ${FEED_PAGE + 1}`,
      [ctx.user.id, before ?? null],
    ),
  );
  return {
    posts: rows.slice(0, FEED_PAGE).map(({ created_by, ...r }) => ({ ...r, can_remove: mayRemove(ctx, created_by) })),
    more: rows.length > FEED_PAGE,
  };
}

async function visible(tx: Queryable, ctx: WorkspaceCtx, id: string) {
  if (!isUuid(id) || !(await one(tx, `select a.id from announcements a where ${VISIBLE} and a.id=$2`, [ctx.user.id, id]))) throw notFound();
}

/** Give or take back a heart. Safe to repeat. */
export async function setHeart(ctx: WorkspaceCtx, id: string, on: boolean): Promise<{ hearts: number; hearted: boolean }> {
  return ctxTx(ctx, async (tx) => {
    await visible(tx, ctx, id);
    if (on) await tx.query("insert into announcement_hearts (institution_id, announcement_id, user_id) values ($1,$2,$3) on conflict do nothing", [ctx.institution.id, id, ctx.user.id]);
    else await tx.query("delete from announcement_hearts where announcement_id=$1 and user_id=$2", [id, ctx.user.id]);
    const r = await one<{ n: number }>(tx, "select count(*)::int as n from announcement_hearts where announcement_id=$1", [id]);
    return { hearts: r!.n, hearted: on };
  });
}

/** One photo, for people who can see its post. */
export async function feedPhoto(ctx: WorkspaceCtx, photoId: string): Promise<Uint8Array> {
  const photo = await ctxTx(ctx, async (tx) => {
    const p = isUuid(photoId)
      ? await one<{ data: Uint8Array | null; file_key: string | null }>(tx, `select p.data, p.file_key from announcement_photos p join announcements a on a.id=p.announcement_id where ${VISIBLE} and p.id=$2`, [ctx.user.id, photoId])
      : null;
    if (!p) throw notFound();
    return p;
  });
  return readStored(photo);
}

export interface PhotoInput {
  data: Uint8Array;
  alt?: string | null;
}

/** Check and clean photos before anything is written. */
export function readPhotos(input: PhotoInput[]) {
  if (input.length > MAX_PHOTOS) throw invalid({ photos: "feed.error.tooMany" });
  return input.map((p) => {
    const jpeg = p.data.length <= MAX_PHOTO_BYTES ? cleanJpeg(p.data) : null;
    if (!jpeg || jpeg.width > 4000 || jpeg.height > 4000) throw invalid({ photos: "feed.error.photo" });
    return { ...jpeg, alt: p.alt?.trim().slice(0, 200) || null };
  });
}

/** Take a post back: it leaves every feed and inbox, and its photos are deleted for good. */
export async function withdrawPost(ctx: WorkspaceCtx, id: string): Promise<void> {
  assertCan(ctx, "announcements.publish");
  const keys = await ctxTx(ctx, async (tx) => {
    const a = isUuid(id) ? await one<{ created_by: string; withdrawn_at: Date | null }>(tx, "select created_by, withdrawn_at from announcements where id=$1 and kind='announcement' for update", [id]) : null;
    if (!a) throw notFound();
    if (!mayRemove(ctx, a.created_by)) throw forbidden();
    if (a.withdrawn_at) return [];
    await tx.query("update announcements set withdrawn_at=now() where id=$1", [id]);
    const photos = await many<{ file_key: string | null }>(tx, "delete from announcement_photos where announcement_id=$1 returning file_key", [id]);
    for (const t of ["announcement_hearts", "inbox_items"]) await tx.query(`delete from ${t} where announcement_id=$1`, [id]);
    await audit(tx, ctx.institution.id, "announcement.withdrawn", "announcement", id, {});
    return photos.map((p) => p.file_key);
  });
  await removeFiles(keys);
}
