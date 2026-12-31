// The integrations screens, rendered as HTML for the people who use them. No browser: layout and
// clicks are not covered. This proves that every page loads, says what it must and leaks nothing.
import { randomUUID } from "node:crypto";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { I18nProvider } from "@/components/i18n";
import { PlanLock } from "@/components/plan-lock";
import { createT, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { assignTeacher, createSection } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { createEmployee } from "@/server/services/employees";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { listEndpoints } from "@/server/services/integrations";
import { seedIntegrations } from "@/server/dev/seed-integrations";
import Overview from "@/app/w/[slug]/integrations/page";
import NewKey from "@/app/w/[slug]/integrations/keys/new/page";
import NewEndpoint from "@/app/w/[slug]/integrations/webhooks/new/page";
import Endpoint from "@/app/w/[slug]/integrations/webhooks/[id]/page";
import Calendar from "@/app/w/[slug]/integrations/calendar/page";
import ApiReference from "@/app/w/[slug]/integrations/api/page";
import Timetable from "@/app/w/[slug]/timetable/page";
import { ctxFor, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const now = vi.hoisted(() => ({ ctx: null as unknown, locale: "en" as "en" | "km" }));
vi.mock("@/server/workspace", () => ({ getWorkspace: async () => now.ctx, actionWorkspace: async () => now.ctx }));
vi.mock("@/server/i18n", () => ({ getLocale: async () => now.locale, getT: async () => createT(messagesFor(now.locale)) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/w/screens/integrations",
  useRouter: () => ({ push() {}, refresh() {} }),
}));

const slug = "screens";
let owner: WorkspaceCtx;
let teacher: WorkspaceCtx;
let endpointId: string;

async function show(page: (p: any) => Promise<ReactNode>, ctx: WorkspaceCtx, o: { locale?: Locale; params?: object; search?: object; readOnly?: boolean } = {}) {
  now.ctx = ctx;
  now.locale = o.locale ?? "en";
  const body = await page({ params: Promise.resolve({ slug, ...o.params }), searchParams: Promise.resolve(o.search ?? {}) });
  const state = { base: `/w/${slug}`, readOnly: !!o.readOnly, modules: null, owner: null, isOwner: true };
  const locked = createElement(PlanLock, { state, children: body });
  const html = renderToStaticMarkup(createElement(I18nProvider, { locale: now.locale, messages: messagesFor(now.locale), children: locked }));
  expect(html.match(/<h1/g)).toHaveLength(1);
  // A missing text would show its key.
  expect(html.match(/>[^<]*\b(integrations|common|error)\.[a-z][a-zA-Z.]*/)?.[0]).toBeUndefined();
  return html;
}

beforeAll(async () => {
  await freshDb();
  const u = await makeUser("Screen Owner");
  await makeInstitution(u, slug);
  await systemQuery(`update institutions set modules = modules || '{"integrations": true}'::jsonb`);
  owner = await ctxFor(u, slug);
  const campusId = (await listCampuses(owner))[0].id;
  const personId = (await createEmployee(owner, { employeeNumber: "E-1", displayName: "Tola Teacher", jobTitle: "Teacher", isEducator: true, campusIds: [campusId], email: "", startDate: owner.today })).personId;
  const section = await createSection(owner, { name: "Grade 7", kind: "homeroom", campusId });
  await assignTeacher(owner, { sectionId: section.id, personId, startDate: owner.today });
  const tu = await makeUser("Tola Teacher");
  await acceptInvitation(tu, tokenOf((await createInvitation(owner, { email: tu.email, role: "teacher", personId })).link));
  teacher = await ctxFor(tu, slug);
  await seedIntegrations({ owner, teacher });
  endpointId = (await listEndpoints(owner))[0].id;
});

describe("integrations screens", () => {
  it("load in English and Khmer", async () => {
    for (const locale of ["en", "km"] as const) {
      for (const page of [Overview, NewKey, NewEndpoint, ApiReference]) await show(page, owner, { locale });
      for (const filter of ["", "failed", "waiting", "delivered", "cancelled", "nonsense"]) await show(Endpoint, owner, { locale, params: { id: endpointId }, search: { show: filter } });
      await show(Calendar, teacher, { locale });
    }
  });

  it("say on every webhook screen that nothing is sent", async () => {
    const note = "Nothing is sent outside TamDan.";
    expect(await show(Overview, owner)).toContain(note);
    expect(await show(NewEndpoint, owner)).toContain(note);
    const detail = await show(Endpoint, owner, { params: { id: endpointId } });
    for (const text of [note, "Failure simulated for testing", "Try again", "institution_id"]) expect(detail).toContain(text);
    expect(await show(Endpoint, owner, { params: { id: endpointId }, search: { show: "failed" } })).not.toContain("Simulated, not sent");
  });

  it("show no key hash, calendar hash or signing secret", async () => {
    const secrets = await systemQuery<{ v: string }>("select key_hash as v from api_keys union all select secret from webhook_endpoints union all select token_hash from calendar_feeds");
    expect(secrets).toHaveLength(3);
    const html = [await show(Overview, owner), await show(Endpoint, owner, { params: { id: endpointId } }), await show(Calendar, teacher)].join();
    for (const s of secrets) expect(html).not.toContain(s.v);
  });

  it("are the owner's only, except the personal calendar page", async () => {
    for (const page of [Overview, NewKey, NewEndpoint, ApiReference]) await expect(show(page, teacher)).rejects.toThrow("NOT_FOUND");
    await expect(show(Endpoint, teacher, { params: { id: endpointId } })).rejects.toThrow("NOT_FOUND");
    for (const id of [randomUUID(), "x"]) await expect(show(Endpoint, owner, { params: { id } })).rejects.toThrow("NOT_FOUND");
    await expect(show(Calendar, owner)).rejects.toThrow("NOT_FOUND");
    expect(await show(Timetable, teacher)).toContain(`/w/${slug}/integrations/calendar`);
    expect(await show(Timetable, owner)).not.toContain("integrations/calendar");
  });

  it("explain a module that is off", async () => {
    const off = (c: WorkspaceCtx): WorkspaceCtx => ({ ...c, institution: { ...c.institution, modules: { ...c.institution.modules, integrations: false } } });
    for (const page of [Overview, NewKey, NewEndpoint, ApiReference]) expect(await show(page, off(owner))).toContain("Integrations are switched off");
    expect(await show(Calendar, off(teacher))).toContain("Integrations are switched off");
    expect(await show(Timetable, off(teacher))).not.toContain("integrations/calendar");
  });

  it("keep the buttons that end access usable in a read-only workspace", async () => {
    const disabled = (html: string) => Object.fromEntries([...html.matchAll(/<button type="submit"([^>]*)>([^<]+)<\/button>/g)].map((m) => [m[2], / disabled=/.test(m[1])]));
    expect(disabled(await show(Endpoint, owner, { params: { id: endpointId }, readOnly: true }))).toMatchObject({ Pause: false, Remove: false, "Send a test event": true, "Save changes": true });
    expect(disabled(await show(Calendar, teacher, { readOnly: true }))).toEqual({ "Turn off": false, "Replace the address": true });
    expect(disabled(await show(NewKey, owner, { readOnly: true }))).toEqual({ "Create key": true });
  });
});
