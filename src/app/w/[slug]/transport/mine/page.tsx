import type { ReactNode } from "react";
import { Ban, Bus, CalendarClock, Check, CircleHelp, Clock, LogOut, X, type LucideIcon } from "lucide-react";
import { Badge, Card, CardHeader, DefList, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canSeeOwnTransport, myTransport, type MyPlace, type MyTrip } from "@/server/services/transport";
import { fmtDate, fmtTime } from "../../attendance/format";
import { DirectionBadge, NotAvailable, TransportOff } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("transport.mine.title") };
}

const LOOK: Record<MyTrip["state"], { tone: BadgeTone; icon: LucideIcon }> = {
  not_started: { tone: "neutral", icon: Clock },
  not_listed: { tone: "warn", icon: CircleHelp },
  unmarked: { tone: "warn", icon: CircleHelp },
  boarded: { tone: "brand", icon: Check },
  not_boarded: { tone: "neutral", icon: X },
  off: { tone: "ok", icon: LogOut },
  cancelled: { tone: "danger", icon: Ban },
};

/** One learner's own transport. Guardians get one card per linked learner. */
export default async function MyTransportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const title = t("transport.mine.title");
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={title} />;
  if (!canSeeOwnTransport(ctx)) return <NotAvailable title={title} heading={t("transport.mine.noAccess")} body={t("transport.mine.noAccessBody")} icon={Bus} />;
  const people = await myTransport(ctx);

  const facts = (p: MyPlace) => {
    const out: [ReactNode, ReactNode][] = [[t("transport.mine.stop"), p.stop_name]];
    if (p.directions !== "home") out.push([t("transport.mine.pickup"), p.pickup_time ?? t("transport.route.noTime")]);
    if (p.directions !== "to_school") out.push([t("transport.mine.dropoff"), p.dropoff_time ?? t("transport.route.noTime")]);
    out.push([t("transport.mine.vehicle"), [p.vehicle, p.plate].filter(Boolean).join(" · ")]);
    if (p.end_date) out.push([t("transport.mine.place"), t("transport.mine.until", { date: fmtDate(locale, p.end_date) })]);
    return out;
  };
  const times = (p: MyPlace) => [p.directions !== "home" && p.pickup_time, p.directions !== "to_school" && p.dropoff_time].filter(Boolean).join(" / ");
  const heading = (key: string) => <h3 className="mb-2 text-sm font-semibold text-ink">{t(`transport.mine.${key}`)}</h3>;

  return (
    <>
      <PageHeader title={title} description={t("transport.mine.intro")} />
      <div className="space-y-5">
        {people.map((p) => (
          <Card key={p.person_id} aria-labelledby={`p-${p.person_id}`}>
            <CardHeader id={`p-${p.person_id}`} title={p.display_name} description={p.current?.route_name} />
            {!p.current && !p.upcoming.length && !p.today.length ? (
              <EmptyState icon={Bus} title={t("transport.mine.none")} body={t("transport.mine.noneBody")} />
            ) : (
              <div className="space-y-5 p-4 sm:p-5">
                <section>
                  {heading("today")}
                  {p.today.length === 0 && <p className="text-sm text-ink-muted">{t("transport.mine.noToday")}</p>}
                  <ul className="space-y-2">
                    {p.today.map((x) => (
                      <li key={x.direction} className="rounded-lg border border-line p-3 text-sm">
                        <p className="flex flex-wrap items-center gap-2">
                          <DirectionBadge d={x.direction} t={t} />
                          <TripState state={x.state} label={t(`transport.mine.state.${x.state}`)} />
                          {x.at && (x.state === "boarded" || x.state === "off") && <span className="text-ink-muted tabular-nums">{t("transport.trip.at", { time: fmtTime(locale, x.at, ctx.institution.timezone) })}</span>}
                        </p>
                        {x.cancel_reason && <p className="mt-1 break-words text-ink-muted">{t("transport.trip.cancelledReason", { reason: x.cancel_reason })}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
                {p.current && <DefList items={facts(p.current)} />}
                {p.upcoming.length > 0 && (
                  <section>
                    {heading("upcoming")}
                    <ul className="space-y-2">
                      {p.upcoming.map((u) => (
                        <li key={u.id} className="flex items-start gap-2 text-sm text-ink">
                          <CalendarClock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                          <span className="min-w-0 space-y-1 break-words">
                            <span className="block">{t("transport.mine.from", { date: fmtDate(locale, u.start_date), route: u.route_name, stop: u.stop_name })}</span>
                            <span className="flex flex-wrap items-center gap-2 text-ink-muted tabular-nums">
                              <DirectionBadge d={u.directions} t={t} />
                              {times(u)}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {p.cancelled.length > 0 && (
                  <section>
                    {heading("cancelled")}
                    <ul className="space-y-2 text-sm">
                      {p.cancelled.map((c) => (
                        <li key={`${c.trip_date}-${c.direction}`} className="flex items-start gap-2">
                          <Ban aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                          <span className="min-w-0 break-words text-ink">
                            {t("transport.mine.cancelledLine", { date: fmtDate(locale, c.trip_date), direction: t(`transport.direction.${c.direction}`) })}
                            {c.cancel_reason && <span className="block text-ink-muted">{t("transport.trip.cancelledReason", { reason: c.cancel_reason })}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}

/** A badge stays on one line; the one long explanation wraps instead. */
function TripState({ state, label }: { state: MyTrip["state"]; label: string }) {
  const { tone, icon: Icon } = LOOK[state];
  if (state !== "not_listed")
    return (
      <Badge tone={tone} icon={Icon}>
        {label}
      </Badge>
    );
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-warn">
      <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      {label}
    </span>
  );
}
