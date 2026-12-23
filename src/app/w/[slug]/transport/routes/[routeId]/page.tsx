import { notFound } from "next/navigation";
import { AlertTriangle, Archive, MapPin, Pencil, UserPlus, Users } from "lucide-react";
import { Badge, Card, CardHeader, DefList, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { CANCEL_AHEAD_DAYS, DIRECTIONS, getRoute, type StaffOption } from "@/server/services/transport";
import { addDays } from "@/lib/dates";
import { fmtDate } from "../../../attendance/format";
import { archiveRouteAction } from "../../actions";
import { ClashAlert, RiderLine, TransportOff, stopTimes } from "../../parts";
import { CancelTripForm } from "../../trips/cancel-form";
import { missing } from "../form-page";

export async function generateMetadata() {
  return { title: (await getT())("transport.rider.route") };
}

export default async function RoutePage({ params }: { params: Promise<{ slug: string; routeId: string }> }) {
  const { slug, routeId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.title")} />;
  if (!can(ctx, "transport.manage")) notFound();
  const r = await getRoute(ctx, routeId).catch(missing);
  const base = `/w/${slug}/transport`;
  const person = (p: StaffOption | null) =>
    p && (
      <span className="flex flex-wrap items-center gap-2">
        {p.display_name}
        {p.left && (
          <Badge tone="warn" icon={AlertTriangle}>
            {t("transport.attention.chooseStaff")}
          </Badge>
        )}
      </span>
    );
  return (
    <>
      <PageHeader
        title={r.name}
        description={r.campus_name}
        back={{ href: base, label: t("transport.title") }}
        actions={
          r.archived ? (
            <ActionButton action={archiveRouteAction} hidden={{ slug, id: r.id, archived: "0" }} size="md">
              {t("transport.route.restore")}
            </ActionButton>
          ) : (
            <>
              <LinkButton href={`${base}/riders/new?route=${r.id}`}>
                <UserPlus aria-hidden className="h-4 w-4" />
                {t("transport.rider.assign")}
              </LinkButton>
              <LinkButton href={`${base}/routes/${r.id}/edit`} variant="secondary">
                <Pencil aria-hidden className="h-4 w-4" />
                {t("transport.route.edit")}
              </LinkButton>
            </>
          )
        }
      />
      <ClashAlert clashes={r.clashes} t={t} />
      <div className="space-y-5">
        <Card className="p-4 sm:p-5">
          {r.archived && (
            <p className="mb-3">
              <Badge icon={Archive}>{t("transport.route.archived")}</Badge>
            </p>
          )}
          <DefList
            items={[
              [t("transport.route.vehicle"), r.vehicle ? [r.vehicle.name, r.vehicle.plate, t("transport.vehicle.seatsCount", { seats: r.vehicle.seats })].filter(Boolean).join(" · ") : t("transport.route.noVehicle")],
              [t("transport.route.driver"), person(r.driver)],
              [t("transport.route.assistant"), person(r.assistant)],
              [t("transport.route.note"), r.note],
            ]}
          />
          {r.vehicle && (
            <ul className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink tabular-nums">
              {DIRECTIONS.map((d) => (
                <li key={d}>
                  {t("transport.route.peak", { direction: t(`transport.direction.${d}`), used: r.peak[d].used, seats: r.vehicle!.seats })}
                  {r.peak[d].on > ctx.today && <span className="text-ink-muted"> · {t("transport.route.peakOn", { date: fmtDate(locale, r.peak[d].on) })}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card aria-labelledby="stops">
          <CardHeader id="stops" title={t("transport.route.stops")} description={t("transport.route.stopsHint")} />
          <ol className="divide-y divide-line">
            {r.stops.map((s, i) => (
              <li key={s.id} className="flex items-start gap-3 px-4 py-3 text-sm sm:px-5">
                <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
                <div className="min-w-0">
                  <p className="font-medium break-words text-ink">
                    {i + 1}. {s.name}
                  </p>
                  <p className="text-ink-muted tabular-nums">{stopTimes(t, s)}</p>
                  <p className="text-ink-muted">{t("transport.route.ridersHere", { n: s.riders })}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>

        <Card aria-labelledby="riders">
          <CardHeader id="riders" title={t("transport.rider.title")} description={t("transport.rider.intro")} />
          {r.riders.length === 0 ? (
            <EmptyState icon={Users} title={t("transport.rider.empty")} body={t("transport.rider.emptyBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {r.riders.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <RiderLine r={x} t={t} locale={locale} showRoute={false} />
                  <LinkButton href={`${base}/riders/${x.id}`} variant="secondary" size="sm" className="min-h-10">
                    {t("transport.rider.open")}
                    <span className="sr-only">: {x.display_name}</span>
                  </LinkButton>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {!r.archived && (
          <>
            <Card>
              <CardHeader title={t("transport.route.cancelTrip")} description={t("transport.route.cancelTripIntro")} />
              <div className="p-4 sm:p-5">
                <CancelTripForm slug={slug} routeId={r.id} today={ctx.today} lastDay={addDays(ctx.today, CANCEL_AHEAD_DAYS)} />
              </div>
            </Card>
            <ActionButton action={archiveRouteAction} hidden={{ slug, id: r.id, archived: "1" }} variant="ghost" size="md" confirm={t("transport.route.archiveConfirm")}>
              <Archive aria-hidden className="h-4 w-4" />
              {t("transport.route.archive")}
            </ActionButton>
          </>
        )}
      </div>
    </>
  );
}
