"use server";
// Leave actions. Every call rebuilds the workspace context; the leave service checks the module,
// permission, campus scope, version and whose request it is.
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { cancelLeave, createLeaveType, decideLeave, previewLeave, requestLeave, saveLeaveSettings, setAllowance, setLeaveTypeArchived, updateLeaveType, withdrawLeave } from "@/server/services/leave";

const ctxOf = (fd: FormData) => actionWorkspace(String(fd.get("slug") ?? ""));

export interface QuoteInput {
  personId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  dayPart: string;
}

export async function previewLeaveAction(slug: string, input: QuoteInput) {
  return run(async () => previewLeave(await actionWorkspace(slug), input));
}

export async function requestLeaveAction(fd: FormData) {
  return run(async () => requestLeave(await ctxOf(fd), formObject(fd)));
}

export async function decideLeaveAction(fd: FormData) {
  return run(async () => decideLeave(await ctxOf(fd), formObject(fd)));
}

export async function withdrawLeaveAction(fd: FormData) {
  return run(async () => withdrawLeave(await ctxOf(fd), formObject(fd)));
}

export async function cancelLeaveAction(fd: FormData) {
  return run(async () => cancelLeave(await ctxOf(fd), formObject(fd)));
}

export async function saveLeaveSettingsAction(fd: FormData) {
  return run(async () => saveLeaveSettings(await ctxOf(fd), formObject(fd)));
}

export async function saveLeaveTypeAction(fd: FormData) {
  return run(async () => {
    const ctx = await ctxOf(fd);
    const { id, ...o } = formObject(fd);
    if (id) await updateLeaveType(ctx, id, o);
    else await createLeaveType(ctx, o);
  });
}

export async function archiveLeaveTypeAction(fd: FormData) {
  return run(async () => setLeaveTypeArchived(await ctxOf(fd), String(fd.get("id") ?? ""), fd.get("archived") === "1"));
}

export async function setAllowanceAction(fd: FormData) {
  return run(async () => setAllowance(await ctxOf(fd), formObject(fd)));
}
