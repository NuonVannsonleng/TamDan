"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { resolveReview, retryReview } from "@/server/services/online-payments";

export async function retryReviewAction(fd: FormData) {
  return run(async () => retryReview(await actionWorkspace(String(fd.get("slug"))), String(fd.get("id"))));
}

export async function resolveReviewAction(fd: FormData) {
  return run(async () => resolveReview(await actionWorkspace(String(fd.get("slug"))), formObject(fd)));
}
