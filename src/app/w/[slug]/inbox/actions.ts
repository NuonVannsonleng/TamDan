"use server";
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { markRead, markAllRead } from "@/server/services/announcements";

/** Mark one of the signed-in user's own inbox items as read (the service rejects anyone else's). */
export async function markReadAction(slug: string, itemId: string) {
  return run(async () => markRead(await actionWorkspace(slug), String(itemId)));
}

export async function markAllReadAction(fd: FormData) {
  return run(async () => markAllRead(await actionWorkspace(String(fd.get("slug") ?? ""))));
}
