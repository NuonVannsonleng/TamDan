"use server";
import { formObject, run } from "@/server/action";
import { deliverSoon } from "@/server/deliver";
import { actionWorkspace } from "@/server/workspace";
import * as help from "@/server/services/help";
import type { WorkspaceCtx } from "@/server/access/context";

/** Run one help service with the form's fields, then send the notices it queued. */
function act<T>(fd: FormData, fn: (ctx: WorkspaceCtx, o: Record<string, string>) => Promise<T>) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await fn(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function createRequestAction(fd: FormData) {
  return act(fd, (ctx, o) => help.createRequest(ctx, o));
}
export async function replyAction(fd: FormData) {
  return act(fd, (ctx, o) => help.addReply(ctx, o));
}
export async function statusAction(fd: FormData) {
  return act(fd, (ctx, o) => help.setRequestStatus(ctx, o));
}
export async function urgentAction(fd: FormData) {
  return act(fd, (ctx, o) => help.setRequestUrgent(ctx, o));
}
export async function assignAction(fd: FormData) {
  return act(fd, (ctx, o) => help.assignRequest(ctx, o));
}
export async function moveAction(fd: FormData) {
  return act(fd, (ctx, o) => help.moveRequest(ctx, o));
}

export async function createTopicAction(fd: FormData) {
  return act(fd, (ctx, o) => help.createTopic(ctx, o));
}
export async function updateTopicAction(fd: FormData) {
  return act(fd, (ctx, o) => help.updateTopic(ctx, o.topicId, o));
}
export async function archiveTopicAction(fd: FormData) {
  return act(fd, (ctx, o) => help.setTopicArchived(ctx, o.topicId, o.archived === "true"));
}
export async function addAgentAction(fd: FormData) {
  return act(fd, (ctx, o) => help.addTopicAgent(ctx, o));
}
export async function removeAgentAction(fd: FormData) {
  return act(fd, (ctx, o) => help.removeTopicAgent(ctx, o));
}

/** Employees for the agent picker: the narrow view of people, for topic managers only. */
export async function findAgentAction(slug: string, q: string) {
  return run(async () => help.findAgents(await actionWorkspace(slug), String(q)));
}
