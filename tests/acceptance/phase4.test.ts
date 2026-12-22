// Phase 4 acceptance (spec section 8): "A school enables only the services it uses. Delivery failures
// are visible and retries do not duplicate messages." Plus rules that cut across the services.
// Details of each service are in tests/{library,inventory,transport,dormitories,events,certificates,
// help,messaging,phase4-core}.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { freshDb } from "../helpers";
import { codeOf, demoCtx, demoUser, personByNumber, TODAY } from "./helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery, tenantTx } from "@/server/db";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import { buildNav } from "@/server/nav";
import { MODULES, type ModuleKey } from "@/lib/templates";
import * as library from "@/server/services/library";
import * as inventory from "@/server/services/inventory";
import * as transport from "@/server/services/transport";
import * as dorms from "@/server/services/dormitories";
import * as events from "@/server/services/events";
import * as certs from "@/server/services/certificates";
import * as help from "@/server/services/help";
import * as messaging from "@/server/services/messaging";
import { deliverDue } from "@/server/services/messaging-core";
import { getStudent, listStudents } from "@/server/services/students";
import { getEmployee, listEmployees, offboardEmployee } from "@/server/services/employees";

const S = "sunrise-demo";
const as = (who: string, today = TODAY) => demoCtx(who, S, today);
const SERVICES = ["library", "inventory", "transport", "dormitories", "events", "certificates", "help", "messaging"] as const;
const TABLES = [
  "library_titles", "library_copies", "library_loans", "library_loan_events", "library_holds", "inventory_locations", "inventory_items", "inventory_movements", "inventory_assets",
  "inventory_asset_assignments", "transport_vehicles", "transport_routes", "transport_stops", "transport_riders", "dormitories", "dormitory_rooms", "dormitory_stays", "events",
  "event_registrations", "certificate_templates", "certificates", "help_topics", "help_topic_agents", "help_requests", "help_messages", "help_request_events", "contact_preferences",
  "contact_consent_events", "message_batches", "message_deliveries", "message_attempts",
];
const manage: Record<(typeof SERVICES)[number], (c: WorkspaceCtx) => Promise<unknown>> = {
  library: (c) => library.deskSummary(c),
  inventory: (c) => inventory.listItems(c),
  transport: (c) => transport.listRoutes(c),
  dormitories: (c) => dorms.listDormitories(c),
  events: (c) => events.eventAudienceOptions(c),
  certificates: (c) => certs.listCertificates(c),
  help: (c) => help.listQueue(c),
  messaging: (c) => messaging.listBatches(c),
};
const navOf = (c: WorkspaceCtx) => buildNav(c).groups.flatMap((g) => g.items.map((i) => i.href.replace(`/w/${S}`, "")));
const PATHS: Record<(typeof SERVICES)[number], string> = {
  library: "/library", inventory: "/inventory", transport: "/transport", dormitories: "/dormitories", events: "/events", certificates: "/certificates", help: "/help", messaging: "/messages",
};

describe("acceptance · phase 4", () => {
  beforeAll(async () => {
    await freshDb();
    await seedDemo({ today: TODAY });
  });

  it("outcome 1: a school uses only the services it turned on", async () => {
    const user = await demoUser("sunrise.owner");
    const [before] = await systemQuery<{ modules: Record<string, boolean> }>("select modules from institutions where slug=$1", [S]);
    const set = async (mods: Record<string, boolean>) => {
      await systemQuery("update institutions set modules=$2 where slug=$1", [S, JSON.stringify(mods)]);
      return (await loadWorkspaceCtx(user, S, { today: TODAY }))!;
    };
    const all = Object.fromEntries(MODULES.map((m) => [m, true])) as Record<ModuleKey, boolean>;
    for (const m of SERVICES) {
      const off = await set({ ...all, [m]: false });
      const nav = navOf(off);
      for (const other of SERVICES) {
        expect(await codeOf(manage[other](off)), `${m} off → ${other}`).toBe(other === m ? "forbidden" : "ok");
        expect(nav.some((h) => h === PATHS[other]), `${m} off, menu → ${other}`).toBe(other !== m);
      }
    }
    await set(before.modules);
    // The other demo institutions never turned them on, and see no trace of them.
    const mekong = await demoCtx("mekong.owner", "mekong-demo");
    for (const m of SERVICES) expect(await codeOf(manage[m](mekong)), m).toBe("forbidden");
    const menu = buildNav(mekong).groups.flatMap((g) => g.items.map((i) => i.href));
    for (const p of Object.values(PATHS)) expect(menu.some((h) => h.endsWith(p)), p).toBe(false);
  });

  it("outcome 2: failures are visible, and no retry sends a message twice", async () => {
    const director = await as("sunrise.director");
    const copies = async () =>
      (await systemQuery<{ n: number }>("select coalesce(max(n),0)::int as n from (select count(*) as n from dev_outbox where idempotency_key is not null group by to_email, channel, subject, body, link) x"))[0].n;
    const { rows } = await messaging.listBatches(director, { kind: "broadcast" });
    expect(rows[0].failed).toBe(1); // failures come first
    const [bad] = (await messaging.listDeliveries(director, rows[0].id, { status: "failed" })).rows;
    expect(bad).toMatchObject({ status: "failed", reason: "address_rejected" });
    expect(bad.address).toMatch(/•••/);

    // Send with a lost answer, sent twice by an impatient person, with the worker running in between.
    const librarian = await demoUser("sunrise.librarian");
    await systemQuery("update contact_preferences set message_address='+85500010003' where user_id=$1", [librarian.id]);
    const msg = { channels: ["email", "message"], audience: { campusIds: [], sectionIds: [], roles: ["librarian", "registrar"] }, subject: "Library closed on Friday", body: "Stock count.", requestKey: randomUUID() };
    const first = await messaging.sendBroadcast(director, msg);
    await deliverDue();
    expect(await messaging.sendBroadcast(director, msg)).toEqual({ id: first.id, created: false });
    for (const minutes of [2, 10, 60, 600]) await deliverDue({ now: new Date(Date.now() + minutes * 60_000) });
    await messaging.retryBatch(director, { batchId: first.id, which: "failed" });
    await deliverDue();
    const sent = await systemQuery<{ to_email: string; channel: string; n: number }>("select to_email, channel, count(*)::int as n from dev_outbox where subject='Library closed on Friday' group by 1,2 order by 2,1");
    expect(sent.map((x) => [x.channel, x.n])).toEqual([["email", 1], ["email", 1], ["message", 1]]);
    expect(await messaging.getBatch(director, first.id)).toMatchObject({ sent: 3, failed: 1, waiting: 0 });
    expect(await copies()).toBe(1);
  });

  it("gives each role only its own services, and service staff no people records", async () => {
    const allowed: Record<string, readonly string[]> = {
      "sunrise.owner": SERVICES,
      "sunrise.director": SERVICES,
      "sunrise.registrar": ["certificates", "help"], // help: named agent of two topics
      "sunrise.librarian": ["library"],
      "sunrise.services": ["inventory", "transport", "dormitories", "events", "help"],
      "sunrise.hr": [],
      "sunrise.finance": [],
      "sunrise.driver": [],
      dara: [],
      "sunrise.student": [],
      "sunrise.guardian": [],
    };
    for (const [who, may] of Object.entries(allowed)) {
      const c = await as(who);
      for (const m of SERVICES) expect(await codeOf(manage[m](c)), `${who} → ${m}`).toBe(may.includes(m) ? "ok" : "forbidden");
    }
    const learner = await personByNumber(S, "S-002");
    const teacher = (await as("dara")).personId;
    for (const who of ["sunrise.librarian", "sunrise.services"]) {
      const c = await as(who);
      expect(await codeOf(listStudents(c, {})), who).not.toBe("ok");
      expect(await codeOf(getStudent(c, learner)), who).not.toBe("ok");
      expect(await codeOf(listEmployees(c, {})), who).not.toBe("ok");
      expect(await codeOf(getEmployee(c, teacher)), who).not.toBe("ok");
    }
  });

  it("a workspace connection reads no phase 4 rows of another institution, and direct ids mean nothing there", async () => {
    const [sunrise] = await systemQuery<{ id: string }>("select id from institutions where slug=$1", [S]);
    const [mekong] = await systemQuery<{ id: string }>("select id from institutions where slug='mekong-demo'");
    for (const table of TABLES) {
      const seen = async (inst: string) => (await tenantTx({ institutionId: inst, userId: null }, (tx) => tx.query<{ institution_id: string }>(`select distinct institution_id from ${table}`))).rows.map((r) => r.institution_id);
      expect(await seen(sunrise.id), table).toEqual([sunrise.id]);
      expect(await seen(mekong.id), table).toEqual([]);
    }
    await systemQuery(`update institutions set modules = modules || '${JSON.stringify(Object.fromEntries(SERVICES.map((m) => [m, true])))}'::jsonb where id=$1`, [mekong.id]);
    const c = await demoCtx("mekong.owner", "mekong-demo");
    const id = async (table: string, col = "id") => (await systemQuery<{ id: string }>(`select ${col} as id from ${table} where institution_id=$1 limit 1`, [sunrise.id]))[0].id;
    const calls: Record<string, Promise<unknown>> = {
      title: library.getTitle(c, await id("library_titles")),
      borrower: library.getBorrower(c, await id("library_loans", "person_id")),
      loan: library.returnLoan(c, await id("library_loans")),
      item: inventory.getItem(c, await id("inventory_items")),
      asset: inventory.getAsset(c, await id("inventory_assets")),
      route: transport.getRoute(c, await id("transport_routes")),
      trip: transport.getTrip(c, await id("transport_routes"), "home"),
      rider: transport.getRider(c, await id("transport_riders")),
      room: dorms.getRoom(c, await id("dormitory_rooms")),
      stay: dorms.getStay(c, await id("dormitory_stays")),
      event: events.getEvent(c, await id("events")),
      participants: events.listParticipants(c, await id("events")),
      certificate: certs.getCertificate(c, await id("certificates")),
      request: help.getRequest(c, await id("help_requests")),
      batch: messaging.getBatch(c, await id("message_batches")),
      delivery: messaging.retryDelivery(c, { deliveryId: await id("message_deliveries") }),
    };
    for (const [name, call] of Object.entries(calls)) expect(await codeOf(call), name).toBe("not_found");
  });

  it("nothing shows the owner or a message manager that a confidential request exists", async () => {
    const owner = await as("sunrise.owner");
    const [secret] = await systemQuery<{ id: string; number: string; subject: string }>("select r.id, r.number, r.subject from help_requests r join help_topics t on t.id=r.topic_id where t.confidential limit 1");
    expect(await codeOf(help.getRequest(owner, secret.id))).toBe("not_found");
    const seen = JSON.stringify([
      await help.listQueue(owner, { status: "all" }),
      await help.listQueue(owner, { status: "all", q: secret.number }),
      await messaging.listBatches(owner),
      await systemQuery("select * from audit_events where institution_id=$1", [owner.institution.id]),
    ]);
    for (const x of [secret.id, secret.number, secret.subject]) expect(seen).not.toContain(x);
  });

  it("access to services ends with employment", async () => {
    const hr = await as("sunrise.hr");
    const before = await as("sunrise.driver");
    expect(before.isRouteStaff).toBe(true);
    const [route] = (await transport.listTrips(before)).rows;
    expect(await codeOf(transport.getTrip(before, route.route_id, route.direction))).toBe("ok");
    expect(await library.openLoansForLeaver(hr, before.personId)).toBeGreaterThan(0);
    expect(await inventory.equipmentHeldByLeaver(hr, before.personId)).toBeGreaterThan(0);
    await offboardEmployee(hr, before.personId, { effectiveDate: TODAY, reason: "" });
    const after = await loadWorkspaceCtx(await demoUser("sunrise.driver"), S, { today: "2026-12-22" });
    if (after) {
      expect(after.isRouteStaff).toBe(false);
      expect(await codeOf(transport.listTrips(after))).toBe("forbidden");
      expect(await codeOf(inventory.myEquipment(after))).toBe("forbidden");
    }
    const services = await as("sunrise.services", "2026-12-22");
    expect((await transport.transportAttention(services)).staff.map((s) => s.name)).toContain("Bunthoeun Demo");
  });
});
