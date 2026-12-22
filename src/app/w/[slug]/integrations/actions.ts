"use server";
import { after } from "next/server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import * as integrations from "@/server/services/integrations";
import { createFeed, turnOffFeed } from "@/server/services/calendar-feed";
import { deliverWebhooks } from "@/server/services/webhooks-core";

/** After the response: handle what was just queued instead of waiting for the next worker run. */
function deliverSoon(institutionId: string) {
  after(async () => {
    try {
      await deliverWebhooks({ institutionId });
    } catch (e) {
      console.error("[webhooks] delivery run failed:", (e as Error)?.name);
    }
  });
}

export async function createKeyAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return integrations.createApiKey(await actionWorkspace(o.slug), { ...o, scopes: fd.getAll("scopes") });
  });
}

export async function revokeKeyAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    await integrations.revokeApiKey(await actionWorkspace(o.slug), o.keyId);
  });
}

export async function createEndpointAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return integrations.createEndpoint(await actionWorkspace(o.slug), { ...o, eventTypes: fd.getAll("eventTypes") });
  });
}

export async function updateEndpointAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    await integrations.updateEndpoint(await actionWorkspace(o.slug), { ...o, eventTypes: fd.getAll("eventTypes") });
  });
}

export async function endpointStatusAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    await integrations.setEndpointStatus(ctx, o);
    if (o.status === "active") deliverSoon(ctx.institution.id);
  });
}

export async function retryAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await integrations.retryDeliveries(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function testEventAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    await integrations.sendTestEvent(ctx, o);
    deliverSoon(ctx.institution.id);
  });
}

export async function createFeedAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return createFeed(await actionWorkspace(o.slug), o);
  });
}

export async function turnOffFeedAction(fd: FormData) {
  return run(async () => turnOffFeed(await actionWorkspace(formObject(fd).slug)));
}
