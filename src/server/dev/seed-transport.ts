// Synthetic transport data for one demo institution (local development and tests only).
import { addDays } from "@/lib/dates";
import type { WorkspaceCtx } from "../access/context";
import { assignRider, completeTrip, getRoute, getTrip, markAllOff, markRider, openTrip, saveRoute, saveVehicle } from "../services/transport";

export interface SeedTransportIds {
  /** Someone with transport.manage on this campus, e.g. the services officer. */
  services: WorkspaceCtx;
  campusId: string;
  /** A current employee with an account: drives the first route. */
  driverPersonId: string;
  /** At least 12 active learners; index 0 has an account and a guardian. */
  learnerPersonIds: string[];
}

/**
 * Two vehicles, two routes, eleven riders since last week, and yesterday's trip in completed form.
 * Today's trips are left for the driver to open. The second route has no driver ("needs attention")
 * and no free seat on the way in.
 */
export async function seedTransport(ids: SeedTransportIds): Promise<void> {
  const { services, campusId, learnerPersonIds: L } = ids;
  const lastWeek: WorkspaceCtx = { ...services, today: addDays(services.today, -7) };
  const yesterday: WorkspaceCtx = { ...services, today: addDays(services.today, -1) };

  const route = async (vehicle: { name: string; plate: string; seats: number }, name: string, driverPersonId: string, stops: [string, string, string][]) => {
    const v = await saveVehicle(lastWeek, vehicle);
    const r = await saveRoute(lastWeek, { name, campusId, vehicleId: v.id, driverPersonId, assistantPersonId: "", note: "", stops: stops.map(([stop, pickup, dropoff]) => ({ name: stop, pickup, dropoff })) });
    return { id: r.id, stops: (await getRoute(lastWeek, r.id)).stops.map((s) => s.id) };
  };
  const river = await route({ name: "Demo bus 1", plate: "2A-0001", seats: 12 }, "River road (demo)", ids.driverPersonId, [
    ["Old market", "06:30", "17:15"],
    ["River bridge", "06:40", "17:05"],
    ["Pagoda gate", "06:50", "16:55"],
  ]);
  const north = await route({ name: "Demo van 2", plate: "2A-0002", seats: 3 }, "North side (demo)", "", [
    ["Health centre", "06:35", "17:10"],
    ["North crossroads", "06:45", "17:00"],
  ]);
  const place = (r: { id: string; stops: string[] }, i: number, stop: number, directions = "both") => assignRider(lastWeek, { personId: L[i], routeId: r.id, stopId: r.stops[stop], directions, startDate: lastWeek.today, endDate: "" });
  for (let i = 0; i < 7; i++) await place(river, i, i % 3);
  await place(river, 7, 1, "to_school");
  await place(north, 8, 0);
  await place(north, 9, 1);
  await place(north, 10, 1, "to_school");

  // Yesterday on the way in: one learner wasn't at the stop, everyone else arrived.
  const { id } = await openTrip(yesterday, { routeId: river.id, direction: "to_school" });
  for (let i = 0; i < 8; i++) await markRider(yesterday, { tripId: id, personId: L[i], to: i === 4 ? "not_boarded" : "boarded", seen: "unmarked" });
  const version = async () => (await getTrip(yesterday, river.id, "to_school")).version;
  await markAllOff(yesterday, { tripId: id, version: await version() });
  await completeTrip(yesterday, { tripId: id, version: await version() });
}
