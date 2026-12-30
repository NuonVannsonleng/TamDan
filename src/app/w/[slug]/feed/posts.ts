import type { Locale, TFn } from "@/lib/i18n";
import { timeAgo } from "@/lib/ago";
import type { WorkspaceCtx } from "@/server/access/context";
import { listFeed } from "@/server/services/feed";
import { fmtDateTime } from "../attendance/format";

export interface PostView {
  id: string;
  title: string;
  body: string;
  /** The person who posted it, when known. */
  author: string | null;
  /** "2 hr ago", and the exact time for whoever wants it. */
  ago: string;
  exact: string;
  iso: string;
  inboxId: string | null;
  unread: boolean;
  hearts: number;
  hearted: boolean;
  canRemove: boolean;
  photos: { src: string; width: number; height: number; alt: string }[];
}

/** One page of posts, ready to show. */
export async function feedPage(ctx: WorkspaceCtx, t: TFn, locale: Locale, before?: string | null): Promise<{ posts: PostView[]; more: boolean }> {
  const tz = ctx.institution.timezone;
  const { posts, more } = await listFeed(ctx, before);
  return {
    more,
    posts: posts.map((p) => {
      return {
        id: p.id,
        title: p.title,
        body: p.body,
        author: p.author,
        ago: timeAgo(locale, p.published_at, tz, t("feed.now")),
        exact: fmtDateTime(locale, p.published_at, tz),
        iso: new Date(p.published_at).toISOString(),
        inboxId: p.inbox_id,
        unread: p.unread,
        hearts: p.hearts,
        hearted: p.hearted,
        canRemove: p.can_remove,
        photos: p.photos.map((x, i) => ({ src: `/api/w/${ctx.institution.slug}/photos/${x.id}`, width: x.width, height: x.height, alt: x.alt ?? t("feed.photoAlt", { n: i + 1, total: p.photos.length, name: p.author ?? ctx.institution.name }) })),
      };
    }),
  };
}
