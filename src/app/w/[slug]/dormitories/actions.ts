"use server";
import { formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import type { WorkspaceCtx } from "@/server/access/context";
import { cancelReservation, changeStayEnd, checkIn, checkOut, findResidents, moveStay, reserveBed, saveDormitory, saveRoom, setDormitoryArchived, setRoomArchived } from "@/server/services/dormitories";
import { respond } from "../transport/respond";

type Fields = Record<string, string>;
const submit = <T>(fd: FormData, fn: (ctx: WorkspaceCtx, o: Fields) => Promise<T>) =>
  respond(async () => {
    const o = formObject(fd);
    return fn(await actionWorkspace(o.slug), o);
  });

export async function saveDormitoryAction(fd: FormData) {
  return submit(fd, saveDormitory);
}
export async function archiveDormitoryAction(fd: FormData) {
  return submit(fd, (ctx, o) => setDormitoryArchived(ctx, o.id, o.archived === "1"));
}
export async function saveRoomAction(fd: FormData) {
  return submit(fd, saveRoom);
}
export async function archiveRoomAction(fd: FormData) {
  return submit(fd, (ctx, o) => setRoomArchived(ctx, o.id, o.archived === "1"));
}
export async function reserveBedAction(fd: FormData) {
  return submit(fd, reserveBed);
}
export async function checkInAction(fd: FormData) {
  return submit(fd, checkIn);
}
export async function changeEndAction(fd: FormData) {
  return submit(fd, changeStayEnd);
}
export async function checkOutAction(fd: FormData) {
  return submit(fd, checkOut);
}
export async function cancelReservationAction(fd: FormData) {
  return submit(fd, cancelReservation);
}
export async function moveStayAction(fd: FormData) {
  return submit(fd, moveStay);
}

/** The browser gets only what the picker shows. */
export async function searchResidentsAction(slug: string, q: string) {
  return respond(async () =>
    (await findResidents(await actionWorkspace(slug), String(q))).map(({ person_id, display_name, local_name, number, detail }) => ({ person_id, display_name, local_name, number, detail })),
  );
}
