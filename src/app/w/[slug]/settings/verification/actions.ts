"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { MAX_DOCUMENT_BYTES, requestVerification, withdrawVerification } from "@/server/services/verification";

export async function requestVerificationAction(fd: FormData) {
  return run(async () => {
    const { slug, ...o } = formObject(fd);
    const f = fd.get("document");
    // One byte too many is enough to be refused; nothing bigger is read into memory.
    const photo = f instanceof File && f.size > 0 ? new Uint8Array(await f.slice(0, MAX_DOCUMENT_BYTES + 1).arrayBuffer()) : null;
    return requestVerification(await actionWorkspace(slug), o, photo);
  });
}

export async function withdrawVerificationAction(fd: FormData) {
  return run(async () => withdrawVerification(await actionWorkspace(String(fd.get("slug"))), String(fd.get("id"))));
}
