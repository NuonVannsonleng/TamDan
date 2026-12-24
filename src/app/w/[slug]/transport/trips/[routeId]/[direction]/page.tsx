import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canSeeTrips, getTrip } from "@/server/services/transport";
import { fmtDate, fmtTime } from "../../../../attendance/format";
import { openTripAction } from "../../../actions";
import { DirectionBadge, TransportOff, TripBadge, firstParam, type SearchParams } from "../../../parts";
import { missing } from "../../../routes/form-page";
import { CancelTripForm } from "../../cancel-form";
import { BoardingList } from "./boarding-list";
import { ReopenForm } from "./reopen-form";

export async function generateMetadata() {
  return { title: (await getT())("transport.trip.title") };
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export default async function TripPage({ params, searchParams }: { params: Promise<{ slug: string; routeId: string; direction: string }>; searchParams: SearchParams }) {
  const { slug, routeId, direction } = await params;
  const day = firstParam((await searchParams).date);
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.trip.title")} />;
  if (!canSeeTrips(ctx)) notFound();
  const trip = await getTrip(ctx, routeId, direction, day).catch(missing);
  const base = `/w/${slug}/transport/trips`;
  const marks = trip.stops.flatMap((s) => s.riders.map((r) => r.mark));
  const count = (m: string) => marks.filter((x) => x === m).length;
  const open = trip.status === "open";
  const closed = trip.status === "completed" || trip.status === "cancelled";
  return (
    <>
      <PageHeader
        title={trip.route_name}
        description={[fmtDate(locale, trip.date, "full"), trip.vehicle, trip.plate].filter(Boolean).join(" · ")}
        back={{ href: trip.date === ctx.today || trip.access === "staff" ? base : `${base}?date=${trip.date}`, label: t("transport.trip.title") }}
      />
      <p className="mb-4 flex flex-wrap gap-2">
        <DirectionBadge d={trip.direction} t={t} />
        <TripBadge status={trip.status} t={t} />
      </p>
      <div className="space-y-5">
        {trip.status === "not_started" && (
          <Card className="p-4 sm:p-5">
            {trip.can_open ? (
              <ActionForm action={openTripAction}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="routeId" value={trip.route_id} />
                <input type="hidden" name="direction" value={trip.direction} />
                <p className="mb-4 text-sm text-ink">{trip.expected ? t("transport.trip.startIntro", { n: trip.expected }) : t("transport.trip.startEmpty")}</p>
                <SubmitButton size="lg" className="min-h-14 w-full sm:w-auto">
                  {t("transport.trip.start")}
                </SubmitButton>
              </ActionForm>
            ) : (
              <p className="text-sm text-ink">{t(trip.date > ctx.today ? "transport.trip.notToday" : "transport.trip.neverStarted")}</p>
            )}
          </Card>
        )}
        {trip.status === "cancelled" && (
          <Alert tone="warning" title={t("transport.trip.cancelled")}>
            {trip.cancel_reason && t("transport.trip.cancelledReason", { reason: trip.cancel_reason })}
          </Alert>
        )}
        {trip.status === "completed" && (
          <Alert tone="success" title={t("transport.trip.completed")}>
            {trip.completed_at && <p>{t("transport.trip.completedAt", { time: fmtTime(locale, trip.completed_at, ctx.institution.timezone) })}</p>}
            <p>{[t("transport.trip.riders", { n: marks.length }), t("transport.trip.off", { n: count("off") }), t("transport.trip.notBoarded", { n: count("not_boarded") })].join(" · ")}</p>
          </Alert>
        )}
        {open && marks.length === 0 && (
          <Card>
            <EmptyState icon={Users} title={t("transport.trip.startEmpty")} />
          </Card>
        )}
        {trip.id && (open || marks.length > 0) && (
          <BoardingList
            slug={slug}
            tripId={trip.id}
            version={trip.version}
            open={open}
            timeZone={ctx.institution.timezone}
            stops={trip.stops.map((s) => ({
              id: s.id,
              name: s.name,
              time: s.time,
              riders: s.riders.map((r) => ({
                id: r.person_id,
                name: r.display_name,
                localName: r.local_name !== r.display_name ? r.local_name : null,
                className: r.class_name,
                mark: r.mark,
                markedAt: iso(r.marked_at),
                alightedAt: iso(r.alighted_at),
              })),
            }))}
          />
        )}
        {trip.can_cancel && (
          <details className="rounded-2xl border border-line bg-card card-shadow">
            <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium text-ink sm:px-5">{t("transport.trip.cancel")}</summary>
            <div className="border-t border-line p-4 sm:p-5">
              <CancelTripForm slug={slug} routeId={trip.route_id} trip={{ date: trip.date, direction: trip.direction, version: trip.version }} />
            </div>
          </details>
        )}
        {closed && trip.id && trip.access === "manage" && (
          <Card>
            <CardHeader title={t(trip.status === "cancelled" ? "transport.trip.reopenCancelled" : "transport.trip.reopen")} />
            <div className="p-4 sm:p-5">
              <ReopenForm slug={slug} tripId={trip.id} version={trip.version} />
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
