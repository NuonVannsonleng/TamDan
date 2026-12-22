// The same form for a new route and for changing one.
import { notFound } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { getRoute, listVehicles, type StaffOption } from "@/server/services/transport";
import { AppError } from "@/server/errors";
import { TransportOff } from "../parts";
import { RouteForm } from "./route-form";

export async function RouteFormPage({ slug, routeId }: { slug: string; routeId?: string }) {
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const newTitle = t("transport.route.newTitle");
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={newTitle} />;
  if (!can(ctx, "transport.manage")) notFound();
  const route = routeId ? await getRoute(ctx, routeId).catch(missing) : null;
  if (route?.archived) notFound();
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "transport.manage", c.id));
  const vehicles = await listVehicles(ctx);
  const base = `/w/${slug}/transport`;
  const person = (p: StaffOption | null) => p && { person_id: p.person_id, display_name: p.display_name, local_name: p.local_name, number: p.number, detail: p.detail };
  const gone = route ? (["driver", "assistant"] as const).filter((role) => route[role]?.left).map((role) => t(`transport.attention.${role}`, { route: route.name })) : [];
  return (
    <>
      <PageHeader title={route ? t("transport.route.editTitle", { name: route.name }) : newTitle} back={route ? { href: `${base}/routes/${route.id}`, label: route.name } : { href: base, label: t("transport.title") }} />
      {gone.length > 0 && (
        <Alert tone="warning" className="mb-4">
          {gone.map((g) => (
            <p key={g}>{g}</p>
          ))}
        </Alert>
      )}
      <Card className="p-4 sm:p-5">
        <RouteForm
          key={route?.version ?? 0}
          slug={slug}
          campuses={campuses.map((c) => ({ id: c.id, name: c.name }))}
          vehicles={vehicles.map((v) => ({ id: v.id, name: v.name, seats: v.seats }))}
          route={
            route && {
              id: route.id,
              version: route.version,
              name: route.name,
              campusId: route.campus_id,
              vehicleId: route.vehicle_id ?? "",
              note: route.note ?? "",
              driver: person(route.driver),
              assistant: person(route.assistant),
              stops: route.stops.map((s) => ({ id: s.id, name: s.name, pickup: s.pickup_time ?? "", dropoff: s.dropoff_time ?? "" })),
            }
          }
        />
      </Card>
    </>
  );
}

/** Records outside the caller's scope look the same as records that don't exist. */
export function missing(e: unknown): never {
  if (e instanceof AppError && e.code === "not_found") notFound();
  throw e;
}
