"use server";
import { formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { deliverSoon } from "@/server/deliver";
import type { WorkspaceCtx } from "@/server/access/context";
import {
  assignRider,
  cancelRider,
  cancelTrip,
  completeTrip,
  endRider,
  findRiders,
  findRouteStaff,
  markAllOff,
  markRider,
  moveRider,
  openTrip,
  reopenTrip,
  saveRoute,
  saveVehicle,
  setRouteArchived,
  setVehicleArchived,
  type Mark,
} from "@/server/services/transport";
import { respond } from "./respond";

type Fields = Record<string, string>;

/** Run a service with the submitted fields. Notices written by it are sent after the response. */
const submit = <T>(fd: FormData, fn: (ctx: WorkspaceCtx, o: Fields) => Promise<T>) =>
  respond(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await fn(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });

export async function saveVehicleAction(fd: FormData) {
  return submit(fd, saveVehicle);
}
export async function archiveVehicleAction(fd: FormData) {
  return submit(fd, (ctx, o) => setVehicleArchived(ctx, o.id, o.archived === "1"));
}
export async function saveRouteAction(fd: FormData) {
  return submit(fd, async (ctx, o) => ({ id: (await saveRoute(ctx, o)).id }));
}
export async function archiveRouteAction(fd: FormData) {
  return submit(fd, (ctx, o) => setRouteArchived(ctx, o.id, o.archived === "1"));
}
export async function assignRiderAction(fd: FormData) {
  return submit(fd, assignRider);
}
export async function moveRiderAction(fd: FormData) {
  return submit(fd, moveRider);
}
export async function endRiderAction(fd: FormData) {
  return submit(fd, endRider);
}
export async function cancelRiderAction(fd: FormData) {
  return submit(fd, cancelRider);
}
export async function openTripAction(fd: FormData) {
  return submit(fd, openTrip);
}
export async function markAllOffAction(fd: FormData) {
  return submit(fd, markAllOff);
}
export async function completeTripAction(fd: FormData) {
  return submit(fd, completeTrip);
}
export async function cancelTripAction(fd: FormData) {
  return submit(fd, cancelTrip);
}
export async function reopenTripAction(fd: FormData) {
  return submit(fd, reopenTrip);
}

export async function markRiderAction(slug: string, d: { tripId: string; personId: string; to: Mark; seen: Mark }) {
  return respond(async () => markRider(await actionWorkspace(slug), d));
}

/** The browser gets only what the picker shows. */
const options = (rows: Awaited<ReturnType<typeof findRiders>>) => rows.map(({ person_id, display_name, local_name, number, detail }) => ({ person_id, display_name, local_name, number, detail }));
export async function searchRidersAction(slug: string, q: string) {
  return respond(async () => options(await findRiders(await actionWorkspace(slug), String(q))));
}
export async function searchStaffAction(slug: string, q: string) {
  return respond(async () => options(await findRouteStaff(await actionWorkspace(slug), String(q))));
}
