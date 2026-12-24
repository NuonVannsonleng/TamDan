import Link from "next/link";
import { notFound } from "next/navigation";
import { Bus, ChevronRight } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canSeeTrips, listTrips } from "@/server/services/transport";
import { fmtDate } from "../../attendance/format";
import { DirectionBadge, TransportOff, TransportTabs, TripBadge, firstParam, type SearchParams } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("transport.trip.title") };
}

/** Drivers and assistants: today's own trips. Managers: any day. One large tap target per trip. */
export default async function TripsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.trip.title")} />;
  if (!canSeeTrips(ctx)) notFound();
  const manager = can(ctx, "transport.manage");
  const base = `/w/${slug}/transport/trips`;
  const { date, rows, unfinished } = await listTrips(ctx, { date: firstParam(sp.date) });
  const count = (key: string, n: number) => t(`transport.trip.${key}`, { n });
  return (
    <>
      <PageHeader title={t("transport.trip.title")} description={t(manager ? "transport.trip.introManager" : "transport.trip.introStaff")} />
      {manager && <TransportTabs slug={slug} active="trips" t={t} />}
      {manager && (
        <form method="get" action={base} className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-card card-shadow p-3">
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor="tp-date" className="mb-1 block text-sm font-medium text-ink">
              {t("transport.trip.date")}
            </label>
            <input id="tp-date" type="date" name="date" defaultValue={date} className={inputClass} />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("transport.trip.show")}
          </button>
        </form>
      )}
      <div className="space-y-5">
        {unfinished.length > 0 && (
          <Card aria-labelledby="unfinished">
            <CardHeader id="unfinished" title={t("transport.trip.unfinished")} description={t("transport.trip.unfinishedIntro")} />
            <ul className="divide-y divide-line">
              {unfinished.map((u) => (
                <li key={`${u.route_id}-${u.direction}-${u.trip_date}`}>
                  <Link href={`${base}/${u.route_id}/${u.direction}?date=${u.trip_date}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5">
                    <span className="min-w-0 break-words">
                      <span className="block font-medium text-ink">{u.route_name}</span>
                      <span className="block text-ink-muted">
                        {fmtDate(locale, u.trip_date)} · {t(`transport.direction.${u.direction}`)}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <section aria-labelledby="day">
          <h2 id="day" className="mb-3 text-base font-semibold text-ink">
            {fmtDate(locale, date, "full")}
          </h2>
          {rows.length === 0 ? (
            <Card>
              <EmptyState icon={Bus} title={t("transport.trip.empty")} body={t("transport.trip.emptyBody")} />
            </Card>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {rows.map((r) => (
                <li key={`${r.route_id}-${r.direction}`}>
                  <Link href={`${base}/${r.route_id}/${r.direction}${date === ctx.today ? "" : `?date=${date}`}`} className="flex h-full items-center justify-between gap-3 rounded-2xl border border-line bg-card card-shadow p-4 hover:border-brand-600">
                    <span className="min-w-0 space-y-1.5 text-sm">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-xl font-semibold text-ink tabular-nums">{r.first_time ?? "–"}</span>
                        <DirectionBadge d={r.direction} t={t} />
                        <TripBadge status={r.status} t={t} />
                      </span>
                      <span className="block font-medium break-words text-ink">{r.route_name}</span>
                      <span className="block break-words text-ink-muted">{[r.vehicle, r.plate, manager && (r.driver ?? t("transport.route.noDriver"))].filter(Boolean).join(" · ")}</span>
                      <span className="block text-ink tabular-nums">
                        {[count("riders", r.riders), ...(r.status === "open" ? [count("unmarked", r.unmarked), count("onBoard", r.on_board)] : [])].join(" · ")}
                      </span>
                      {r.cancel_reason && <span className="block break-words text-ink-muted">{t("transport.trip.cancelledReason", { reason: r.cancel_reason })}</span>}
                    </span>
                    <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
