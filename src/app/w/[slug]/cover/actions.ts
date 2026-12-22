"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { AppError } from "@/server/errors";
import { assignCover, cancelCover } from "@/server/services/cover";

export async function assignCoverAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    // Shown next to the list of people instead of the generic form message.
    if (!o.coverPersonId) throw new AppError("validation", "leave.cover.error.choose", { coverPersonId: "leave.cover.error.choose" });
    return assignCover(ctx, o);
  });
}

export async function cancelCoverAction(fd: FormData) {
  return run(async () => cancelCover(await actionWorkspace(String(fd.get("slug") ?? "")), String(fd.get("coverId") ?? "")));
}
