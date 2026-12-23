import Link from "next/link";
import { CalendarDays, CalendarPlus, MapPin } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, buttonClass, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { EVENT_VIEWS, listEvents, type EventView } from "@/server/services/events";
import { EventsOff, EventStatusBadge, Pager, PlacesBadge, RegistrationBadge, firstParam, whenText, type SP } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("events.title") };
}

export default async function EventsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "events")) return <EventsOff t={t} />;

  const manager = can(ctx, "events.manage");
  const base = `/w/${slug}/events`;
  const views: readonly EventView[] = manager ? EVENT_VIEWS : ["upcoming", "past"];
  const view = views.find((v) => v === firstParam(sp.view)) ?? "upcoming";
  const q = firstParam(sp.q).slice(0, 80);
  const list = await listEvents(ctx, { view, q, page: Number(firstParam(sp.page)) || 1 });
  const href = (over: Record<string, string>) => `${base}?${new URLSearchParams(Object.entries({ view, q, ...over }).filter(([, v]) => v !== ""))}`;
  const create = (
    <LinkButton href={`${base}/new`}>
      <CalendarPlus aria-hidden className="h-4 w-4" />
      {t("events.new")}
    </LinkButton>
  );

  return (
    <>
      <PageHeader title={t("events.title")} description={t(manager ? "events.introManager" : "events.intro")} actions={manager ? create : undefined} />
      <Card>
        <form method="get" role="search" action={base} className="flex flex-wrap items-end gap-2 border-b border-line p-4 sm:px-5">
          <input type="hidden" name="view" value={view} />
          <div className="min-w-0 flex-1 basis-56">
            <label htmlFor="ev-q" className="mb-1 block text-sm font-medium text-ink">
              {t("events.list.search")}
            </label>
            <input id="ev-q" name="q" type="search" defaultValue={q} maxLength={80} className={inputClass} />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.search")}
          </button>
          {q && (
            <Link href={href({ q: "" })} className={buttonClass("ghost")}>
              {t("common.clearFilters")}
            </Link>
          )}
        </form>
        <nav aria-label={t("events.list.views")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
          {views.map((v) => (
            <Link
              key={v}
              href={href({ view: v })}
              aria-current={view === v ? "page" : undefined}
              className={cx(
                "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
                view === v ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
              )}
            >
              {t(`events.view.${v}`)}
            </Link>
          ))}
        </nav>
        {list.rows.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={t(q ? "events.list.noMatch" : `events.empty.${view}`)}
            body={t(q ? "events.list.noMatchBody" : manager ? "events.empty.managerBody" : "events.empty.body")}
            actions={manager && !q ? create : undefined}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((e) => {
              const place = [e.location, e.campus_name].filter(Boolean).join(" · ");
              return (
                <li key={e.id}>
                  <Link href={`${base}/${e.id}`} className="block px-4 py-4 hover:bg-surface sm:px-5">
                    <span className="flex flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className={cx("block break-words font-medium text-ink", e.status === "cancelled" && "line-through")}>{e.title}</span>
                        <span className="mt-0.5 block text-sm text-ink">{whenText(e, locale)}</span>
                        {place && (
                          <span className="mt-0.5 flex items-start gap-1 text-sm text-ink-muted">
                            <MapPin aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 break-words">{place}</span>
                          </span>
                        )}
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {(manager || e.status === "cancelled") && <EventStatusBadge e={e} today={ctx.today} t={t} />}
                        {view === "upcoming" && <PlacesBadge e={e} t={t} />}
                      </span>
                    </span>
                    {e.mine.length > 0 && (
                      <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink">
                        {e.mine.map((m) => (
                          <span key={m.person_id} className="inline-flex flex-wrap items-center gap-1.5">
                            <RegistrationBadge status={m.status} t={t} />
                            {m.person_id === ctx.personId ? t("events.reg.you") : m.name}
                          </span>
                        ))}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <Pager page={list.page} pages={list.pages} total={list.total} href={(p) => href({ page: String(p) })} t={t} />
      </Card>
    </>
  );
}
