"use client";
// School news as posts. A post counts as read once its text has been on the screen for a moment.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Heart, Loader2, Trash2, X } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionButton } from "@/components/form";
import { useWriteLocked } from "@/components/plan-lock";
import { InstitutionLine, type SchoolView } from "@/components/institution";
import { buttonClass, cx } from "@/components/ui";
import { markReadAction } from "../inbox/actions";
import { heartAction, moreNewsAction, removePostAction } from "./actions";
import type { PostView } from "./posts";

const READ_AFTER = 1500; // milliseconds
const LONG = 320; // characters

export function Feed({ slug, school, first, more: firstMore }: { slug: string; school: SchoolView; first: PostView[]; more: boolean }) {
  const t = useT();
  const router = useRouter();
  const [older, setOlder] = useState<PostView[]>([]);
  const [more, setMore] = useState(firstMore);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const refresh = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refresh.current), []);

  const seen = useCallback(
    async (inboxId: string) => {
      const res = await markReadAction(slug, inboxId).catch(() => null);
      if (!res?.ok) return; // stays unread; the inbox still has it
      clearTimeout(refresh.current);
      refresh.current = setTimeout(() => router.refresh(), 1200); // the number on the bell
    },
    [slug, router],
  );

  // A refresh can bring the first page forward, so a post may be in both lists.
  const firstIds = new Set(first.map((p) => p.id));
  const posts = [...first, ...older.filter((p) => !firstIds.has(p.id))];

  const loadMore = async () => {
    setState("loading");
    const res = await moreNewsAction(slug, posts[posts.length - 1]!.id).catch(() => null);
    if (!res?.ok) return setState("error");
    setOlder((o) => [...o, ...res.data.posts]);
    setMore(res.data.more);
    setState("idle");
  };

  return (
    <div className="space-y-4">
      {posts.map((p) => (
        <Post key={p.id} slug={slug} school={school} p={p} onSeen={seen} onRemoved={() => setOlder((o) => o.filter((x) => x.id !== p.id))} />
      ))}
      {more && (
        <div className="text-center">
          {state === "error" && (
            <p role="alert" className="mb-2 text-sm text-danger">
              {t("feed.moreError")}
            </p>
          )}
          <button type="button" onClick={loadMore} disabled={state === "loading"} className={buttonClass("secondary")}>
            {state === "loading" && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            {t("feed.more")}
          </button>
        </div>
      )}
    </div>
  );
}

function Post({ slug, school, p, onSeen, onRemoved }: { slug: string; school: SchoolView; p: PostView; onSeen: (inboxId: string) => void; onRemoved: () => void }) {
  const t = useT();
  const long = p.body.length > LONG || p.body.split("\n").length > 6;
  const [whole, setWhole] = useState(!long);
  const [isNew] = useState(p.unread); // keeps its mark during this visit
  const [photo, setPhoto] = useState<number | null>(null);
  const text = useRef<HTMLDivElement>(null);
  const done = useRef(!p.unread || !p.inboxId);

  // A shortened post is read when it is opened, not when it passes by.
  useEffect(() => {
    if (done.current || !whole || !text.current) return;
    let timer: ReturnType<typeof setTimeout>;
    const io = new IntersectionObserver(
      ([e]) => {
        clearTimeout(timer);
        if (e!.isIntersecting && !done.current)
          timer = setTimeout(() => {
            done.current = true;
            onSeen(p.inboxId!);
          }, READ_AFTER);
      },
      { threshold: 0.8 },
    );
    io.observe(text.current);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [whole, p.inboxId, onSeen]);

  return (
    <article aria-labelledby={`post-${p.id}`} className="overflow-hidden rounded-2xl border border-line bg-card card-shadow">
      <div className="flex items-center gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <InstitutionLine school={school}>
            <p className="flex flex-wrap items-center gap-x-1">
              {p.author && <span className="min-w-0 break-words">{t("feed.postedBy", { name: p.author })}</span>}
              <time dateTime={p.iso} title={p.exact}>
                {p.ago}
              </time>
              {isNew && <span className="ml-1 rounded-full bg-action px-2 py-0.5 text-xs font-semibold text-white">{t("feed.new")}</span>}
            </p>
          </InstitutionLine>
        </div>
        {p.canRemove && (
          <ActionButton always action={removePostAction} hidden={{ slug, postId: p.id }} variant="ghost" confirm={t("feed.removeConfirm")} successMessage={t("feed.removed")} onSuccess={onRemoved}>
            <Trash2 aria-hidden className="h-4 w-4 text-ink-muted" />
            <span className="sr-only">
              {t("feed.remove")}: {p.title}
            </span>
          </ActionButton>
        )}
      </div>
      <div ref={text} className="px-4 pt-3 sm:px-5">
        <h3 id={`post-${p.id}`} className="text-balance break-words text-lg font-semibold leading-snug text-heading">
          {p.title}
        </h3>
        <p className={cx("mt-1 whitespace-pre-wrap break-words leading-relaxed text-ink", !whole && "line-clamp-4")}>{p.body}</p>
        {!whole && (
          <button type="button" onClick={() => setWhole(true)} className="min-h-10 font-medium text-brand-700 hover:underline">
            {t("feed.readMore")}
          </button>
        )}
      </div>
      {p.photos.length > 0 && <PhotoGrid photos={p.photos} onOpen={setPhoto} />}
      <div className="px-2 py-1.5 sm:px-3">
        <HeartButton slug={slug} p={p} />
      </div>
      {photo !== null && <PhotoViewer photos={p.photos} start={photo} title={p.title} onClose={() => setPhoto(null)} />}
    </article>
  );
}

function PhotoGrid({ photos, onOpen }: { photos: PostView["photos"]; onOpen: (i: number) => void }) {
  const t = useT();
  const n = photos.length;
  return (
    <div className={cx("mt-3 grid gap-0.5", n > 1 && "grid-cols-2", n === 2 && "aspect-[2/1]", n > 2 && "aspect-[4/3] grid-rows-2")}>
      {photos.map((x, i) => (
        <button key={x.src} type="button" onClick={() => onOpen(i)} className={cx("group relative block min-h-0 overflow-hidden bg-surface-2", n === 3 && i === 0 && "row-span-2")}>
          {/* Portrait photos are cut to a square; the whole photo is one tap away. */}
          <img src={x.src} alt={x.alt} width={x.width} height={x.height} loading="lazy" decoding="async" style={n === 1 ? { aspectRatio: Math.max(1, x.width / x.height) } : undefined} className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]" />
          <span className="sr-only">{t("feed.openPhoto")}</span>
        </button>
      ))}
    </div>
  );
}

function HeartButton({ slug, p }: { slug: string; p: PostView }) {
  const t = useT();
  const locked = useWriteLocked();
  const [on, setOn] = useState(p.hearted);
  const [count, setCount] = useState(p.hearts);
  const [burst, setBurst] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const wanted = useRef(p.hearted);
  const busy = useRef(false);

  // Shown at once. Quick taps are sent one after the other, and only the last wish counts.
  const send = async () => {
    if (busy.current) return;
    busy.current = true;
    let sent: boolean;
    do {
      sent = wanted.current;
      const res = await heartAction(slug, p.id, sent).catch(() => null);
      if (!res?.ok) {
        wanted.current = !sent;
        setOn(!sent);
        setCount((c) => Math.max(0, c + (sent ? -1 : 1)));
        setError(res?.error.message ?? t("feed.heartError"));
        break;
      }
      if (sent === wanted.current) setCount(res.data.hearts);
    } while (sent !== wanted.current);
    busy.current = false;
  };
  const tap = () => {
    const next = !on;
    wanted.current = next;
    setError(null);
    setOn(next);
    setCount((c) => Math.max(0, c + (next ? 1 : -1)));
    if (next) setBurst((b) => b + 1);
    void send();
  };

  return (
    <div data-hue="4" className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={on}
        aria-label={count === 1 ? t("feed.heartOne") : t("feed.heartCount", { count })}
        disabled={locked}
        title={locked ? t("plan.locked") : undefined}
        onClick={tap}
        className={cx("inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-medium tabular-nums hover:bg-hue-50 disabled:opacity-60", on ? "text-hue-ink" : "text-ink-muted")}
      >
        <span className="relative">
          <Heart aria-hidden key={burst} className={cx("h-6 w-6", on && "fill-current", on && burst > 0 && "heart-beat")} />
          {on && burst > 0 && <span aria-hidden key={`b${burst}`} className="heart-burst" />}
        </span>
        <span aria-hidden>{count > 0 ? count : t("feed.heart")}</span>
      </button>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

/** Photos on a dark page. Swiping is the browser's own scrolling, so it follows the finger. */
function PhotoViewer({ photos, start, title, onClose }: { photos: PostView["photos"]; start: number; title: string; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(start);
  const n = photos.length;
  const go = useCallback((i: number, smooth = true) => {
    const el = strip.current;
    el?.scrollTo({ left: i * el.clientWidth, behavior: smooth ? "smooth" : "instant" });
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    d.showModal();
    go(start, false);
  }, [start, go]);
  const close = () => ref.current?.close(); // gives the focus back to the photo; onClose follows
  const round = "flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 focus-visible:outline-white";
  return (
    <dialog
      ref={ref}
      aria-label={t("feed.photosOf", { title })}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(Math.min(n - 1, at + 1));
        if (e.key === "ArrowLeft") go(Math.max(0, at - 1));
      }}
      className="photo-viewer no-print"
    >
      <div
        ref={strip}
        onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        className="flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
      >
        {photos.map((x, i) => (
          <div key={x.src} inert={i !== at} onClick={(e) => e.target === e.currentTarget && close()} className="flex h-full w-full shrink-0 snap-center items-center justify-center sm:p-10">
            <img src={x.src} alt={x.alt} width={x.width} height={x.height} className="max-h-full w-auto max-w-full object-contain" />
          </div>
        ))}
      </div>
      <button type="button" onClick={close} aria-label={t("common.close")} className={cx(round, "absolute right-3 top-[calc(0.75rem_+_env(safe-area-inset-top))]")}>
        <X aria-hidden className="h-6 w-6" />
      </button>
      {n > 1 && (
        <>
          <p aria-live="polite" className="absolute left-4 top-[calc(1.25rem_+_env(safe-area-inset-top))] rounded-full bg-black/50 px-3 py-1 text-sm tabular-nums text-white">
            {t("feed.photoOf", { n: at + 1, total: n })}
          </p>
          <button type="button" onClick={() => go(at - 1)} disabled={at === 0} aria-label={t("feed.previousPhoto")} className={cx(round, "absolute left-3 top-1/2 hidden -translate-y-1/2 disabled:opacity-30 sm:flex")}>
            <ChevronLeft aria-hidden className="h-6 w-6" />
          </button>
          <button type="button" onClick={() => go(at + 1)} disabled={at === n - 1} aria-label={t("feed.nextPhoto")} className={cx(round, "absolute right-3 top-1/2 hidden -translate-y-1/2 disabled:opacity-30 sm:flex")}>
            <ChevronRight aria-hidden className="h-6 w-6" />
          </button>
        </>
      )}
    </dialog>
  );
}
