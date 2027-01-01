"use server";
// Register actions. The client sends plain objects; every call rebuilds the workspace context and
// the attendance service re-checks the teacher assignment, roster, version and submit key.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { noticesSoon } from "@/server/deliver";
import { AppError } from "@/server/errors";
import { correctEntry, getRegister, registerState, saveDraft, submitRegister } from "@/server/services/attendance";

export interface MarkInput {
  personId: string;
  status: "present" | "late" | "absent" | "excused" | null;
  note: string | null;
}

export async function saveDraftAction(slug: string, input: { sessionId: string; baseVersion: number; marks: MarkInput[] }) {
  return run(async () => saveDraft(await actionWorkspace(slug), input));
}

export async function submitRegisterAction(slug: string, input: { sessionId: string; baseVersion: number; submitKey: string; marks: MarkInput[] }) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    const r = await submitRegister(ctx, input);
    noticesSoon(ctx);
    return r;
  });
}

/** After a lost response: what does the server hold for this register? */
export async function registerStateAction(slug: string, sessionId: string) {
  return run(async () => {
    const s = await registerState(await actionWorkspace(slug), sessionId);
    return { status: s.status, version: s.version, submitKey: s.submit_key, submittedAt: s.submitted_at, updatedAt: s.updated_at };
  });
}

/** Fresh roster + marks (used to resolve conflicts and roster changes without losing local marks). */
export async function loadRegisterAction(slug: string, sessionId: string) {
  return run(async () => {
    const v = await getRegister(await actionWorkspace(slug), sessionId);
    return {
      version: v.register?.version ?? 0,
      status: v.register?.status ?? null,
      entries: v.entries.map((e) => ({ personId: e.person_id, displayName: e.display_name, localName: e.local_name, studentNumber: e.student_number, status: e.status, note: e.note })),
    };
  });
}

export async function correctEntryAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    // Explicit check so the person sees the specific message next to the reason field.
    if ((o.reason ?? "").trim().length < 3)
      throw new AppError("validation", "attendance.error.reasonRequired", { reason: "attendance.error.reasonRequired" });
    if (!o.newStatus) throw new AppError("validation", "error.validation", { newStatus: "v.required" });
    await correctEntry(ctx, { entryId: o.entryId, newStatus: o.newStatus, reason: o.reason });
    noticesSoon(ctx);
  });
}
