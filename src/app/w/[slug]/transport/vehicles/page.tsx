import { notFound } from "next/navigation";
import { Bus } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listVehicles } from "@/server/services/transport";
import { ActionButton } from "@/components/form";
import { archiveVehicleAction } from "../actions";
import { TransportOff, TransportTabs, firstParam, type SearchParams } from "../parts";
import { VehicleForm } from "./vehicle-form";

export async function generateMetadata() {
  return { title: (await getT())("transport.vehicle.title") };
}

export default async function VehiclesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const archived = firstParam((await searchParams).show) === "archived";
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.vehicle.title")} />;
  if (!can(ctx, "transport.manage")) notFound();
  const base = `/w/${slug}/transport/vehicles`;
  const rows = await listVehicles(ctx, { archived });
  return (
    <>
      <PageHeader title={t("transport.vehicle.title")} description={t("transport.vehicle.intro")} />
      <TransportTabs slug={slug} active="vehicles" t={t} />
      {!archived && (
        <Card className="mb-5">
          <CardHeader title={t("transport.vehicle.add")} />
          <div className="p-4 sm:p-5">
            <VehicleForm slug={slug} />
          </div>
        </Card>
      )}
      <Card>
        <CardHeader
          title={t(archived ? "transport.filter.archived" : "transport.filter.current")}
          actions={
            <LinkButton href={archived ? base : `${base}?show=archived`} variant="secondary" size="sm" className="min-h-10">
              {t(archived ? "transport.filter.current" : "transport.filter.archived")}
            </LinkButton>
          }
        />
        {rows.length === 0 ? (
          <EmptyState icon={Bus} title={t(archived ? "transport.vehicle.emptyArchived" : "transport.vehicle.empty")} body={archived ? undefined : t("transport.vehicle.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((v) => (
              <li key={v.id} className="px-4 py-3 text-sm sm:px-5">
                <h3 className="font-medium break-words text-ink">{v.name}</h3>
                <p className="break-words text-ink-muted">{[v.plate, t("transport.vehicle.seatsCount", { seats: v.seats })].filter(Boolean).join(" · ")}</p>
                <p className="break-words text-ink-muted">{v.routes.length ? t("transport.vehicle.usedOn", { routes: v.routes.join(", ") }) : !v.elsewhere && t("transport.vehicle.unused")}</p>
                {v.elsewhere ? (
                  <p className="mt-1 text-ink-muted">{t("transport.vehicle.elsewhere")}</p>
                ) : v.archived ? (
                  <div className="mt-2">
                    <ActionButton action={archiveVehicleAction} hidden={{ slug, id: v.id, archived: "0" }} size="md">
                      {t("transport.vehicle.restore")}
                    </ActionButton>
                  </div>
                ) : (
                  <details className="mt-1">
                    <summary className="inline-flex min-h-10 cursor-pointer items-center font-medium text-brand-700">
                      {t("transport.vehicle.edit")}
                      <span className="sr-only">: {v.name}</span>
                    </summary>
                    <div className="space-y-4 pt-2 pb-1">
                      <VehicleForm slug={slug} vehicle={{ id: v.id, name: v.name, plate: v.plate, seats: v.seats }} />
                      <ActionButton action={archiveVehicleAction} hidden={{ slug, id: v.id, archived: "1" }} variant="ghost" size="md" confirm={t("transport.vehicle.archiveConfirm")}>
                        {t("transport.vehicle.archive")}
                      </ActionButton>
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
