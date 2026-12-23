import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { getRider, placeOptions } from "@/server/services/transport";
import { DirectionBadge, RiderBadges, RiderLine, TransportOff, period, stopTimes } from "../../parts";
import { missing } from "../../routes/form-page";
import { CancelPlaceForm, EndForm, MoveForm } from "../forms";

export async function generateMetadata() {
  return { title: (await getT())("transport.rider.title") };
}

export default async function RiderPage({ params }: { params: Promise<{ slug: string; riderId: string }> }) {
  const { slug, riderId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.rider.title")} />;
  if (!can(ctx, "transport.manage")) notFound();
  const { rider: r, history } = await getRider(ctx, riderId).catch(missing);
  const base = `/w/${slug}/transport`;
  const holds = r.state === "current" || r.state === "upcoming";
  const canMove = holds && !r.inactive;
  const details: [ReactNode, ReactNode][] = [
    [
      t("transport.rider.route"),
      <Link key="route" href={`${base}/routes/${r.route_id}`} className="inline-flex min-h-10 items-center text-brand-700 hover:underline">
        {r.route_name}
      </Link>,
    ],
    [t("transport.rider.stop"), `${r.stop_name} · ${stopTimes(t, r, r.directions)}`],
    [t("transport.mine.place"), period(t, locale, "transport.rider", r.start_date, r.end_date)],
  ];
  if (r.end_reason) details.push([t("transport.rider.reason"), r.end_reason]);
  return (
    <>
      <PageHeader title={r.display_name} description={[r.local_name !== r.display_name && r.local_name, r.number, r.class_name].filter(Boolean).join(" · ")} back={{ href: `${base}/riders`, label: t("transport.rider.title") }} />
      <div className="space-y-5">
        <Card className="space-y-4 p-4 sm:p-5">
          <p className="flex flex-wrap gap-2">
            <RiderBadges r={r} t={t} />
            <DirectionBadge d={r.directions} t={t} />
          </p>
          <DefList items={details} />
        </Card>
        {canMove && (
          <Card>
            <CardHeader title={t("transport.rider.move")} description={t("transport.rider.moveIntro")} />
            <div className="max-w-2xl p-4 sm:p-5">
              <MoveForm
                slug={slug}
                riderId={r.id}
                routes={await placeOptions(ctx)}
                today={ctx.today}
                initial={{ routeId: r.route_id, stopId: r.stop_id, directions: r.directions, startDate: r.start_date > ctx.today ? r.start_date : ctx.today, endDate: r.end_date ?? "" }}
              />
            </div>
          </Card>
        )}
        {r.state === "current" && (
          <Card>
            <CardHeader title={t("transport.rider.endTitle")} description={t("transport.rider.endIntro")} />
            <div className="max-w-2xl p-4 sm:p-5">
              <EndForm slug={slug} riderId={r.id} lastDay={ctx.today} min={r.start_date} max={r.end_date ?? undefined} />
            </div>
          </Card>
        )}
        {holds && r.start_date >= ctx.today && (
          <Card>
            <CardHeader title={t("transport.rider.cancel")} description={t("transport.rider.cancelIntro")} />
            <div className="max-w-2xl p-4 sm:p-5">
              <CancelPlaceForm slug={slug} riderId={r.id} />
            </div>
          </Card>
        )}
        <Card>
          <CardHeader title={t("transport.rider.history")} />
          {history.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("transport.rider.noHistory")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((h) => (
                <li key={h.id} className="px-4 py-3 sm:px-5">
                  <RiderLine r={h} t={t} locale={locale} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
