"use server";
import { formObject, run } from "@/server/action";
import { deliverSoon } from "@/server/deliver";
import { actionWorkspace } from "@/server/workspace";
import * as messaging from "@/server/services/messaging";

export interface MessageInput {
  channels: string[];
  audience: { campusIds: string[]; sectionIds: string[]; roles: string[] };
}

export async function previewSendAction(slug: string, input: MessageInput) {
  return run(async () => messaging.previewSend(await actionWorkspace(slug), input));
}

/** Send once: the same requestKey on a retry returns the first message. */
export async function sendBroadcastAction(slug: string, input: MessageInput & { subject: string; body: string; requestKey: string }) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    const r = await messaging.sendBroadcast(ctx, input);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function retryAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = o.deliveryId ? await messaging.retryDelivery(ctx, o) : o.batchId ? await messaging.retryBatch(ctx, o) : await messaging.retryHelpNotices(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function cancelBatchAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return messaging.cancelBatch(await actionWorkspace(o.slug), o.batchId);
  });
}
