"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { deliverSoon } from "@/server/deliver";
import { invalid } from "@/server/errors";
import { findServicePeople } from "@/server/services/service-people";
import {
  cancelEvent,
  cancelRegistration,
  cancelRegistrationFor,
  createEvent,
  markEventAttendance,
  previewEventAudience,
  publishEvent,
  registerForEvent,
  registerPerson,
  updateEvent,
} from "@/server/services/events";
import { assertCan, assertModule } from "@/server/access/context";

export interface AudienceInput {
  campusIds: string[];
  sectionIds: string[];
  roles: string[];
}

function audienceOf(raw: string | undefined): unknown {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    throw invalid({ audience: "v.invalid" });
  }
}

/** Accounts the audience reaches today. The server resolves and scope-checks the audience. */
export async function previewEventAudienceAction(slug: string, audience: AudienceInput) {
  return run(async () => previewEventAudience(await actionWorkspace(slug), audience));
}

export async function saveEventAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const input = { ...o, audience: audienceOf(o.audience) };
    if (!o.eventId) return createEvent(ctx, input);
    const r = await updateEvent(ctx, input);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function publishEventAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await publishEvent(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function cancelEventAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await cancelEvent(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function registerAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await registerForEvent(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function cancelRegistrationAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await (o.registrationId ? cancelRegistrationFor(ctx, o) : cancelRegistration(ctx, o));
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function registerPersonAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const r = await registerPerson(ctx, o);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

export async function findParticipantAction(slug: string, q: string) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    assertModule(ctx, "events");
    assertCan(ctx, "events.manage");
    return findServicePeople(ctx, "events.manage", String(q), ["learner", "employee"]);
  });
}

export async function markAttendanceAction(slug: string, eventId: string, marks: { registrationId: string; attended: boolean | null }[]) {
  return run(async () => markEventAttendance(await actionWorkspace(slug), { eventId, marks }));
}
