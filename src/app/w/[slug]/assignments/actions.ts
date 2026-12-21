"use server";
// Assignment submission. The service re-checks enrollment, deadline, late rules, file count,
// size and type (by content) and the idempotent submit key.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { submitAssignment } from "@/server/services/submissions";

export async function submitAssignmentAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const files = await Promise.all(
      fd
        .getAll("files")
        .filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && (f as File).size > 0)
        .map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })),
    );
    return submitAssignment(ctx, { assessmentId: o.assessmentId, body: o.body ?? null, submitKey: o.submitKey, files });
  });
}
