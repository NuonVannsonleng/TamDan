// Phase 4 foundation: roles, module switches, database rules, notices and the delivery engine.
// Spec outcome: "Delivery failures are visible and retries do not duplicate messages."
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { deliverDue, MAX_ATTEMPTS, notifyUsers, queueBatch, reachSummary, requeueDelivery, simulatedProvider, type DeliveryProvider } from "@/server/services/messaging-core";
import { listInbox, listPublished } from "@/server/services/announcements";
import { findServicePeople, servicePerson } from "@/server/services/service-people";
import { createStudent } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { listCampuses } from "@/server/services/campuses";
import { canGrantRole, permissionsForRoles, ROLE_PERMISSIONS } from "@/lib/permissions";
import { defaultModules, MODULES, OPTIONAL_MODULES } from "@/lib/templates";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";
import type { UserRow } from "@/server/services/accounts";

const TODAY = "2026-12-21";
let owner: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let learner: string;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function member(name: string, email: string, role = "staff", verified = true) {
  const u = await makeUser(name, email, true);
  const { link } = await createInvitation(a, { email: u.email, role, personId: null });
  await acceptInvitation(u, link.split("/").pop()!);
  if (!verified) await systemQuery("update users set email_verified_at=null where id=$1", [u.id]);
  return u;
}
const optIn = (userId: string, phone: string) =>
  systemQuery(
    `insert into contact_preferences (institution_id, user_id, message_enabled, message_address, message_verified_at) values ($1,$2,true,$3,now())
     on conflict (institution_id, user_id) do update set message_enabled=true, message_address=$3, message_verified_at=now()`,
    [a.institution.id, userId, phone],
  );
const send = (users: UserRow[], channels: ("email" | "message")[] = ["email"], key: string = randomUUID()) =>
  ctxTx(a, (tx) => queueBatch(tx, a, { userIds: users.map((u) => u.id), channels, requestKey: key, text: { subject: "Hello", body: "Text" } }));
const rows = (batch: string) =>
  systemQuery<{ id: string; status: string; reason: string | null; attempts: number; channel: string }>("select id, status, reason, attempts, channel from message_deliveries where batch_id=$1 order by channel, created_at", [batch]);
const arrived = async (batch: string) =>
  (await systemQuery<{ n: number }>("select count(*)::int as n from dev_outbox o join message_deliveries d on d.id::text=o.idempotency_key where d.batch_id=$1", [batch]))[0].n;

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(owner, "alpha-p4");
  await makeInstitution(ownerB, "beta-p4");
  await systemQuery(`update institutions set modules = modules || '{"messaging": true}'::jsonb`);
  a = await ctxFor(owner, "alpha-p4", TODAY);
  b = await ctxFor(ownerB, "beta-p4", TODAY);
  const [c] = await listCampuses(a);
  learner = (await createStudent(a, { studentNumber: "S-1", displayName: "Lina Test", localName: "លីណា", campusId: c.id })).personId;
  await createEmployee(a, { employeeNumber: "E-1", displayName: "Lin Staff", jobTitle: "Driver", isEducator: false, campusIds: [c.id], email: "", startDate: "2026-01-01" });
});
beforeEach(async () => {
  await systemQuery("delete from message_attempts");
  await systemQuery("delete from message_deliveries");
  await systemQuery("delete from message_batches");
});

describe("roles and modules", () => {
  it("service roles open no student or employee records", () => {
    for (const r of ["librarian", "services_officer"] as const)
      expect(ROLE_PERMISSIONS[r].filter((p) => !/^(library|inventory|transport|dormitory|events|help)\.manage$/.test(p))).toEqual([]);
    expect([...permissionsForRoles(["teacher", "staff", "student", "guardian", "hr_officer", "finance_officer"])].some((p) => /^(library|inventory|transport|dormitory|events|certificates|help|messaging)\./.test(p))).toBe(false);
  });
  it("a director can invite service staff but still not HR or finance", () => {
    const d = { roles: [{ role: "director" as const, campusId: null }] };
    expect(canGrantRole(d, "librarian", null)).toBe(true);
    expect(canGrantRole(d, "services_officer", null)).toBe(true);
    expect(canGrantRole(d, "finance_officer", null)).toBe(false);
  });
  it("phase 4 modules start switched off", () => {
    const m = defaultModules("school");
    for (const k of ["library", "inventory", "transport", "dormitories", "events", "certificates", "help", "messaging"] as const) {
      expect(MODULES).toContain(k);
      expect(OPTIONAL_MODULES).toContain(k);
      expect(m[k]).toBe(false);
    }
  });
});

describe("rules enforced by the database", () => {
  it("history can't be rewritten or deleted by workspace code", async () => {
    for (const sql of [
      "update inventory_movements set quantity=1",
      "delete from inventory_movements",
      "update library_loan_events set note='x'",
      "delete from library_loans",
      "update library_loans set person_id=gen_random_uuid()",
      "update certificates set recipient_name='x'",
      "delete from certificates",
      "update help_messages set body='x'",
      "delete from help_messages",
      "update help_requests set requester_user_id=gen_random_uuid()",
      "update contact_consent_events set action='opted_in'",
      "update message_attempts set outcome='accepted'",
      "delete from message_deliveries",
      "update message_deliveries set attempts=0",
      "update message_batches set body='x'",
      "update dormitory_stays set person_id=gen_random_uuid()",
      "update transport_riders set stop_id=gen_random_uuid()",
    ])
      await expect(ctxTx(a, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/);
  });
  it("every table with an institution has row-level security", async () => {
    expect(
      await systemQuery(
        `select c.relname from pg_class c join pg_attribute t on t.attrelid=c.oid and t.attname='institution_id' and not t.attisdropped
          where c.relkind='r' and c.relnamespace='public'::regnamespace and not c.relrowsecurity`,
      ),
    ).toEqual([]);
  });
});

describe("the narrow view of people", () => {
  it("finds learners and employees by name, local name or number, inside one institution", async () => {
    expect((await findServicePeople(a, "library.manage", "lin", ["learner", "employee"])).map((p) => p.number).sort()).toEqual(["E-1", "S-1"]); // servers sort names by different rules
    expect((await findServicePeople(a, "library.manage", "លីណា", ["learner"])).length).toBe(1);
    expect(await findServicePeople(a, "library.manage", "%%", ["learner"])).toEqual([]);
    expect(await findServicePeople(b, "library.manage", "lin", ["learner", "employee"])).toEqual([]);
    expect(Object.keys((await findServicePeople(a, "library.manage", "lina", ["learner"]))[0]).sort()).toEqual(["campus_ids", "detail", "display_name", "kind", "local_name", "number", "person_id", "user_id"]);
    await expectCode(ctxTx(b, (tx) => servicePerson(tx, b, "library.manage", learner, ["learner"])), "not_found");
  });
});

describe("delivery engine", () => {
  it("sends once, however often sending is requested or the worker runs", async () => {
    const u = await member("Mia", "mia@example.test");
    const key = randomUUID();
    const first = await send([u], ["email"], key);
    expect(await send([u], ["email"], key)).toEqual({ id: first.id, created: false });
    expect(await deliverDue()).toMatchObject({ sent: 1 });
    expect(await deliverDue({ now: at(9999) })).toMatchObject({ sent: 0, retrying: 0 });
    const [d] = await rows(first.id);
    expect(d.status).toBe("sent");
    expect(await ctxTx(a, (tx) => requeueDelivery(tx, a, d.id, { acceptDuplicate: true }))).toBe(false);
    expect(await arrived(first.id)).toBe(1);
  });

  it("two workers at the same moment don't send the same delivery twice", async () => {
    const users = await Promise.all(["w1", "w2", "w3"].map((n) => member(n, `${n}@example.test`)));
    const calls: string[] = [];
    const spy: DeliveryProvider = { ...simulatedProvider, send: async (m) => (calls.push(m.idempotencyKey), simulatedProvider.send(m)) };
    const batch = await send(users);
    const res = await Promise.all([deliverDue({ provider: spy }), deliverDue({ provider: spy })]);
    expect(res[0].sent + res[1].sent).toBe(3);
    expect(new Set(calls).size).toBe(calls.length);
    expect(await arrived(batch.id)).toBe(3);
  });

  // The embedded database has no clock of its own, so this needs a server.
  it.runIf(process.env.TEST_PG_URL)("a message is sent at once, also when the server's clock is behind the database's", async () => {
    const u = await member("Clock", "clock@example.test");
    const batch = await send([u]);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 60 * 60_000 });
    try {
      expect(await deliverDue()).toMatchObject({ sent: 1 });
    } finally {
      vi.useRealTimers();
    }
    expect(await arrived(batch.id)).toBe(1);
  });

  it("a lost answer is retried and arrives once", async () => {
    const u = await member("Lost", "lost.one+lost@example.test");
    const batch = await send([u]);
    expect(await deliverDue()).toMatchObject({ retrying: 1 });
    expect(await arrived(batch.id)).toBe(1); // already delivered; only the answer was lost
    expect(await deliverDue()).toMatchObject({ sent: 0 }); // not due yet
    expect(await deliverDue({ now: at(2) })).toMatchObject({ sent: 1 });
    expect(await arrived(batch.id)).toBe(1);
    expect((await systemQuery("select outcome from message_attempts order by attempt_no")).map((r) => r.outcome)).toEqual(["unknown", "accepted"]);
  });

  it("a worker that stopped halfway is picked up again without a duplicate", async () => {
    const u = await member("Crash", "crash@example.test");
    const batch = await send([u]);
    const crash: DeliveryProvider = { ...simulatedProvider, send: async (m) => (await simulatedProvider.send(m), await systemQuery("update message_deliveries set lease_until = now() - interval '1 minute' where id=$1", [m.idempotencyKey]), new Promise<never>(() => {})) };
    void deliverDue({ provider: crash });
    await expect.poll(async () => (await rows(batch.id))[0].status === "sending" && (await arrived(batch.id)) === 1).toBe(true);
    await expect.poll(async () => (await deliverDue()).sent).toBe(1);
    expect(await arrived(batch.id)).toBe(1);
  });

  it("with a provider that can't recognise repeats, an unanswered message waits for a person", async () => {
    const u = await member("Unsure", "unsure@example.test");
    let sent = 0;
    const plain: DeliveryProvider = { name: "plain", idempotent: false, simulated: true, send: async () => (sent++, sent === 1 ? Promise.reject(new Error("timeout for unsure@example.test")) : { outcome: "accepted", ref: "r" }) };
    const batch = await send([u]);
    expect(await deliverDue({ provider: plain })).toMatchObject({ uncertain: 1, retrying: 0 });
    await deliverDue({ provider: plain, now: at(9999) });
    expect(sent).toBe(1);
    const [d] = await rows(batch.id);
    expect(d).toMatchObject({ status: "uncertain", reason: "no_response" });
    expect(await ctxTx(a, (tx) => requeueDelivery(tx, a, d.id))).toBe(false);
    expect(await ctxTx(a, (tx) => requeueDelivery(tx, a, d.id, { acceptDuplicate: true }))).toBe(true);
    expect(await deliverDue({ provider: plain })).toMatchObject({ sent: 1 });
  });

  it("temporary problems are retried with a growing wait and then shown as failed", async () => {
    const slow = await member("Slow", "slow.one+slow@example.test");
    const batch = await send([slow]);
    expect(await deliverDue()).toMatchObject({ retrying: 1 });
    expect(await deliverDue({ now: at(2) })).toMatchObject({ retrying: 1 });
    expect(await deliverDue({ now: at(3) })).toMatchObject({ sent: 0, retrying: 0 });
    expect(await deliverDue({ now: at(8) })).toMatchObject({ sent: 1 });
    expect(await arrived(batch.id)).toBe(1);

    const down: DeliveryProvider = { ...simulatedProvider, send: async () => ({ outcome: "temporary", reason: "provider_unavailable" }) };
    const second = await send([slow]);
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await deliverDue({ provider: down, now: at(1000 * (i + 1)) });
    const [d] = await rows(second.id);
    expect(d).toMatchObject({ status: "failed", reason: "provider_unavailable", attempts: MAX_ATTEMPTS });
    expect(await ctxTx(a, (tx) => requeueDelivery(tx, a, d.id))).toBe(true);
    expect(await deliverDue()).toMatchObject({ sent: 1 });
    expect(await arrived(second.id)).toBe(1);
  });

  it("a refused address fails at once, with the reason, and the others still arrive", async () => {
    const bad = await member("Bad", "bad.one+bounce@example.test");
    const good = await member("Good", "good@example.test");
    const batch = await send([bad, good]);
    expect(await deliverDue()).toMatchObject({ sent: 1, failed: 1, retrying: 0 });
    expect((await rows(batch.id)).map((r) => [r.status, r.reason]).sort()).toEqual([["failed", "address_rejected"], ["sent", null]]);
  });

  it("phone messages need the person's own opt-in; email needs a verified address and can be turned off", async () => {
    const yes = await member("Yes", "yes@example.test");
    const no = await member("No", "no@example.test");
    const unverified = await member("Unverified", "unverified@example.test", "staff", false);
    const off = await member("Off", "off@example.test");
    await optIn(yes.id, "+85512000100");
    await systemQuery("insert into contact_preferences (institution_id, user_id, email_enabled) values ($1,$2,false)", [a.institution.id, off.id]);
    const all = [yes, no, unverified, off];
    const batch = await send(all, ["email", "message"]);
    const by = async (u: UserRow) => Object.fromEntries((await systemQuery<{ channel: string; r: string }>("select channel, coalesce(reason, status) as r from message_deliveries where batch_id=$1 and user_id=$2", [batch.id, u.id])).map((r) => [r.channel, r.r]));
    expect(await by(yes)).toEqual({ email: "queued", message: "queued" });
    expect(await by(no)).toEqual({ email: "queued", message: "message_not_opted_in" });
    expect(await by(unverified)).toEqual({ email: "email_unverified", message: "message_not_opted_in" });
    expect(await by(off)).toEqual({ email: "email_off", message: "message_not_opted_in" });
    expect(await ctxTx(a, (tx) => reachSummary(tx, a, all.map((u) => u.id), ["email", "message"]))).toEqual({ email: { reachable: 2, skipped: 2 }, message: { reachable: 1, skipped: 3 } });
  });

  it("opting out, leaving, cancelling or switching the module off stops what is still waiting", async () => {
    const [o, l, c, m] = await Promise.all(["optout", "leaver", "cancelled", "module"].map((n) => member(n, `${n}@example.test`)));
    const optedOut = await send([o]);
    await systemQuery("insert into contact_preferences (institution_id, user_id, email_enabled) values ($1,$2,false)", [a.institution.id, o.id]);
    const left = await send([l]);
    await systemQuery("update memberships set status='ended' where user_id=$1", [l.id]);
    const cancelled = await send([c]);
    await systemQuery("update message_batches set cancelled_at=now() where id=$1", [cancelled.id]);
    expect(await deliverDue()).toMatchObject({ sent: 0, skipped: 3 });
    const off = await send([m]);
    await systemQuery(`update institutions set modules = modules || '{"messaging": false}'::jsonb where id=$1`, [a.institution.id]);
    expect(await deliverDue()).toMatchObject({ sent: 0, skipped: 1 });
    await systemQuery(`update institutions set modules = modules || '{"messaging": true}'::jsonb where id=$1`, [a.institution.id]);
    const state = async (id: string) => (await rows(id)).map((r) => [r.status, r.reason]);
    expect(await state(optedOut.id)).toEqual([["skipped", "email_off"]]);
    expect(await state(left.id)).toEqual([["skipped", "no_access"]]);
    expect(await state(cancelled.id)).toEqual([["cancelled", null]]);
    expect(await state(off.id)).toEqual([["skipped", "module_off"]]);
  });

  it("two accounts with the same phone number get one message", async () => {
    const p = await member("Parent one", "p1@example.test");
    const q = await member("Parent two", "p2@example.test");
    await optIn(p.id, "+85512000200");
    await optIn(q.id, "+85512000200");
    const batch = await send([p, q], ["message"]);
    await deliverDue();
    expect((await rows(batch.id)).map((r) => r.reason ?? r.status).sort()).toEqual(["same_address", "sent"]);
    expect(await arrived(batch.id)).toBe(1);
  });

  it("a message is written only if the workflow's own work is saved", async () => {
    const u = await member("Rollback", "rollback@example.test");
    await expect(
      ctxTx(a, async (tx) => {
        await queueBatch(tx, a, { userIds: [u.id], channels: ["email"], requestKey: "rolled-back", text: { subject: "x", body: "y" } });
        throw new Error("lost");
      }),
    ).rejects.toThrow("lost");
    expect(await deliverDue()).toMatchObject({ sent: 0 });
  });
});

describe("notices", () => {
  it("appear once in the reader's language, only for the recipient, and never among announcements", async () => {
    const u = await member("Notice", "notice@example.test");
    const other = await member("Other", "other@example.test");
    const n = () => ctxTx(a, (tx) => notifyUsers(tx, a, { userIds: [u.id, u.id], template: "gradebook.notify", params: { title: "Quiz", section: "7A" }, linkPath: "/my-results", dedupeKey: "quiz-1" }));
    expect(await n()).toBe(1);
    expect(await n()).toBe(0);
    const ctx = await ctxFor(u, "alpha-p4", TODAY);
    const en = await listInbox(ctx, "en");
    const km = await listInbox(ctx, "km");
    expect(en).toHaveLength(1);
    expect(en[0]).toMatchObject({ author: null, link_path: "/my-results" });
    expect(en[0].title).toContain("Quiz");
    expect(km[0].title).not.toBe(en[0].title);
    expect(await listInbox(await ctxFor(other, "alpha-p4", TODAY), "en")).toEqual([]);
    expect(await listPublished(a)).toEqual([]);
    expect((await deliverDue()).sent).toBe(1);
    const [mail] = await systemQuery<{ subject: string; link: string }>("select subject, link from dev_outbox where to_email='notice@example.test' and idempotency_key is not null");
    expect(mail.subject).toContain("Quiz");
    expect(mail.link).toMatch(/\/w\/alpha-p4\/my-results$/);
  });
  it("stay in the inbox only when messaging is off", async () => {
    const u = await member("Quiet", "quiet@example.test");
    const quiet: WorkspaceCtx = { ...a, institution: { ...a.institution, modules: { ...a.institution.modules, messaging: false } } };
    await ctxTx(quiet, (tx) => notifyUsers(tx, quiet, { userIds: [u.id], template: "gradebook.notify", params: { title: "T", section: "S" }, linkPath: "/my-results", dedupeKey: "quiz-2" }));
    expect(await listInbox(await ctxFor(u, "alpha-p4", TODAY))).toHaveLength(1);
    expect(await systemQuery("select 1 from message_batches")).toEqual([]);
  });
});
