// Milestone P4-4: email and opt-in messaging. Spec outcome: "Delivery failures are visible and
// retries do not duplicate messages."
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { addTopicAgent, createRequest, createTopic } from "@/server/services/help";
import { createEmployee } from "@/server/services/employees";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { deliverDue, notifyUsers, reachSummary, currentProvider, simulatedProvider, type DeliveryProvider } from "@/server/services/messaging-core";
import * as messaging from "@/server/services/messaging";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

const TODAY = "2026-12-21";
const users: Record<string, UserRow> = {};
let north: string;
let main: string;
const as = (who: string, slug = "alpha-msg"): Promise<WorkspaceCtx> => ctxFor(users[who], slug, TODAY);
const all = { campusIds: [], sectionIds: [], roles: [] };
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const compose = (over: Record<string, unknown> = {}) => ({ channels: ["email"], audience: { ...all, roles: ["staff"] }, subject: "Road closed", body: "Use the east gate.", requestKey: randomUUID(), ...over });
const send = async (over: Record<string, unknown> = {}, who = "owner") => messaging.sendBroadcast(await as(who), compose(over));
const arrived = async (batch: string) =>
  (await systemQuery<{ n: number }>("select count(*)::int as n from dev_outbox o join message_deliveries d on d.id::text=o.idempotency_key where d.batch_id=$1", [batch]))[0].n;
const row = async (batch: string, name: string, channel = "email") => (await messaging.listDeliveries(await as("owner"), batch)).rows.find((r) => r.name === name && r.channel === channel)!;
const optIn = (who: string, phone: string) =>
  systemQuery(
    `insert into contact_preferences (institution_id, user_id, message_enabled, message_address, message_verified_at)
     select i.id, $1, true, $2, now() from institutions i where i.slug='alpha-msg'
     on conflict (institution_id, user_id) do update set message_enabled=true, message_address=$2, message_verified_at=now()`,
    [users[who].id, phone],
  );

async function join(who: string, role: string, email = `${who}@msg.example.test`, campusId: string | null = null) {
  users[who] = await makeUser(who, email);
  const { link } = await createInvitation(await as("owner"), { email, role, personId: null, campusId });
  await acceptInvitation(users[who], link.split("/").pop()!);
}

beforeAll(async () => {
  await freshDb();
  users.owner = await makeUser("owner");
  users.ownerB = await makeUser("ownerB");
  await makeInstitution(users.owner, "alpha-msg");
  await makeInstitution(users.ownerB, "beta-msg");
  await systemQuery(`update institutions set modules = modules || '{"help": true, "messaging": true}'::jsonb`);
  main = (await listCampuses(await as("owner")))[0].id;
  north = (await addCampus(await as("owner"), "North")).id;
  await join("good", "staff");
  await join("bad", "staff", "bad+bounce@msg.example.test");
  await join("lost", "staff", "lost+lost@msg.example.test");
  await join("off", "staff");
  await join("unverified", "staff");
  await systemQuery("update users set email_verified_at=null where id=$1", [users.unverified.id]);
  await join("northdir", "director", undefined, north);
  await join("northreg", "registrar", undefined, north);
  await messaging.setMyEmail(await as("off"), false);
});
beforeEach(async () => {
  await systemQuery("delete from message_attempts");
  await systemQuery("delete from message_deliveries");
  await systemQuery("delete from message_batches");
  await systemQuery("delete from rate_limits");
});
afterEach(() => vi.restoreAllMocks());

describe("composing", () => {
  it("previews reach and reasons per channel, as counts only, equal to what is then sent", async () => {
    await optIn("good", "+85512000100");
    await optIn("lost", "+85512000100");
    const o = await as("owner");
    const p = await messaging.previewSend(o, { channels: ["message", "email"], audience: { ...all, roles: ["staff"] } });
    expect(p).toEqual({
      people: 5,
      channels: [
        { channel: "email", reachable: 3, skipped: 2, reasons: expect.arrayContaining([{ reason: "email_unverified", count: 1 }, { reason: "email_off", count: 1 }]) },
        { channel: "message", reachable: 1, skipped: 4, reasons: [{ reason: "message_not_opted_in", count: 3 }, { reason: "same_address", count: 1 }] },
      ],
    });
    expect(JSON.stringify(p)).not.toMatch(/@|\+855|good/);
    const ids = ["good", "bad", "lost", "off", "unverified"].map((w) => users[w].id);
    const core = await ctxTx(o, (tx) => reachSummary(tx, o, ids, ["email", "message"]));
    for (const c of p.channels) expect(core[c.channel]).toEqual({ reachable: c.reachable, skipped: c.skipped });
    const b = await send({ channels: ["email", "message"] });
    const v = await messaging.getBatch(o, b.id);
    expect(v).toMatchObject({ waiting: 4, skipped: 6, author: "owner", audience: { campuses: [], sections: [], roles: ["staff"] } });
    for (const c of p.channels) for (const r of c.reasons) expect(v.reasons).toContainEqual({ channel: c.channel, status: "skipped", ...r });
    await systemQuery("update contact_preferences set message_enabled=false, message_address=null, message_verified_at=null");
  });

  it("checks the wording, the channel and the shorter limit for phones", async () => {
    const o = await as("owner");
    const fields = async (over: Record<string, unknown>) => ((await expectCode(messaging.sendBroadcast(o, compose(over)), "validation")) as { fields: Record<string, string> }).fields;
    expect(await fields({ channels: [] })).toHaveProperty("channels");
    expect(await fields({ subject: " ", body: "" })).toMatchObject({ subject: "v.required", body: "v.required" });
    const long = "x".repeat(messaging.PHONE_MAX + 1);
    expect(await fields({ channels: ["email", "message"], body: long })).toEqual({ body: "messaging.error.tooLongPhone" });
    expect((await send({ body: long })).created).toBe(true);
    await expectCode(send({ channels: ["message"] }), "conflict"); // nobody opted in
    expect(await systemQuery("select 1 from message_batches")).toHaveLength(1);
  });

  it("a retry returns the first batch and sends nothing more; other content is a conflict", async () => {
    const d = compose();
    const o = await as("owner");
    const first = await messaging.sendBroadcast(o, d);
    await deliverDue();
    expect(await messaging.sendBroadcast(o, d)).toEqual({ id: first.id, created: false });
    const before = await arrived(first.id);
    await deliverDue({ now: at(5) });
    expect(await arrived(first.id)).toBe(before);
    for (const over of [{ body: "Other" }, { subject: "Other" }, { audience: { ...all, roles: ["director"] } }]) await expectCode(messaging.sendBroadcast(o, { ...d, ...over }), "conflict");
    await expectCode(messaging.sendBroadcast(await as("northdir"), { ...d, audience: { ...all, campusIds: [north] } }), "conflict");
    expect(await systemQuery("select 1 from message_batches")).toHaveLength(1);
    const audit = await systemQuery<{ details: unknown }>("select details from audit_events where action='message.sent' and target_id=$1", [first.id]);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Road|gate|@/);
  });
});

describe("who may see and send", () => {
  it("needs messaging.manage; a campus-limited manager writes to and sees only their own", async () => {
    for (const who of ["good", "northreg"]) {
      await expectCode(send({}, who), "forbidden");
      await expectCode(messaging.listBatches(await as(who)), "forbidden");
    }
    await expectCode(send({ audience: { ...all, campusIds: [main] } }, "northdir"), "forbidden");
    const theirs = await send({ audience: all }, "northdir");
    const owners = await send();
    const n = await as("northdir");
    expect((await messaging.listBatches(n)).rows.map((b) => b.id)).toEqual([theirs.id]);
    expect((await messaging.getBatch(n, theirs.id)).audience!.campuses).toEqual(["North"]);
    await deliverDue();
    const d = await row(owners.id, "bad");
    await expectCode(messaging.getBatch(n, owners.id), "not_found");
    await expectCode(messaging.listDeliveries(n, owners.id), "not_found");
    await expectCode(messaging.retryDelivery(n, { deliveryId: d.id }), "not_found");
    await expectCode(messaging.retryBatch(n, { batchId: owners.id, which: "failed" }), "not_found");
    await expectCode(messaging.cancelBatch(n, owners.id), "not_found");
    expect((await messaging.listBatches(await as("owner"))).total).toBe(2);
  });

  it("a second institution's ids are not found", async () => {
    const b = await send();
    await deliverDue();
    const d = await row(b.id, "bad");
    const x = await as("ownerB", "beta-msg");
    expect((await messaging.listBatches(x)).total).toBe(0);
    await expectCode(messaging.getBatch(x, b.id), "not_found");
    await expectCode(messaging.listDeliveries(x, b.id), "not_found");
    await expectCode(messaging.retryDelivery(x, { deliveryId: d.id }), "not_found");
    await expectCode(messaging.cancelBatch(x, b.id), "not_found");
    await expectCode(messaging.sendBroadcast(x, compose({ audience: { ...all, sectionIds: [randomUUID()] } })), "validation");
  });

  it("module off refuses everyone, the owner included", async () => {
    const o = await as("owner");
    const off = { ...o, institution: { ...o.institution, modules: { ...o.institution.modules, messaging: false } } };
    for (const p of [
      () => messaging.previewSend(off, compose()),
      () => messaging.sendBroadcast(off, compose()),
      () => messaging.listBatches(off),
      () => messaging.getBatch(off, randomUUID()),
      () => messaging.listDeliveries(off, randomUUID()),
      () => messaging.retryDelivery(off, {}),
      () => messaging.retryBatch(off, {}),
      () => messaging.retryHelpNotices(off, {}),
      () => messaging.cancelBatch(off, randomUUID()),
      () => messaging.getMyPreferences(off),
      () => messaging.setMyEmail(off, false),
      () => messaging.setMyMessages(off, false),
      () => messaging.forgetMyPhone(off),
      () => messaging.requestPhoneCode(off, {}),
      () => messaging.confirmPhoneCode(off, {}),
    ])
      await expectCode(p(), "forbidden");
  });
});

describe("results", () => {
  it("shows failures first, with a masked address, a reason and every attempt", async () => {
    const calm = await send({ audience: { ...all, roles: ["registrar"] } });
    const b = await send();
    await send({ audience: { ...all, roles: ["director"] } });
    await deliverDue();
    const o = await as("owner");
    const list = await messaging.listBatches(o);
    expect(list.rows[0]).toMatchObject({ id: b.id, failed: 1, sent: 1, waiting: 1, skipped: 2 });
    expect(list.rows.at(-1)!.id).toBe(calm.id);
    const d = await messaging.listDeliveries(o, b.id);
    expect(d.rows[0]).toMatchObject({ name: "bad", address: "b•••@msg.example.test", status: "failed", reason: "address_rejected", attempts: 1, history: [{ outcome: "permanent", reason: "address_rejected" }] });
    expect(d.rows[1]).toMatchObject({ name: "lost", status: "queued", reason: "no_response" });
    expect(new Date(d.rows[1].next_attempt_at!).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(d.rows)).not.toMatch(/bounce|lost\+/);
    expect((await messaging.listDeliveries(o, b.id, { status: "waiting" })).rows.map((r) => r.name)).toEqual(["lost"]);
    expect((await messaging.listDeliveries(o, b.id, { status: "skipped" })).total).toBe(2);
  });
  it("masks addresses", () => {
    expect(messaging.maskAddress("email", "sokha@school.test")).toBe("s•••@school.test");
    expect(messaging.maskAddress("email", "s@school.test")).toBe("•••@school.test");
    expect(messaging.maskAddress("message", "+85512345678")).toBe("+855•••78");
    expect(messaging.maskAddress("email", null)).toBeNull();
  });

  it("trying again, one or all, never duplicates what arrived", async () => {
    const b = await send();
    await deliverDue();
    await deliverDue({ now: at(2) });
    expect(await arrived(b.id)).toBe(2);
    const o = await as("owner");
    const bad = await row(b.id, "bad");
    const good = await row(b.id, "good");
    expect(await messaging.retryDelivery(o, { deliveryId: good.id, acceptDuplicate: true })).toEqual({ queued: 0, kept: 0 });
    expect(await messaging.retryDelivery(o, { deliveryId: bad.id })).toEqual({ queued: 1, kept: 0 });
    expect(await messaging.retryDelivery(o, { deliveryId: bad.id })).toEqual({ queued: 0, kept: 0 });
    await deliverDue();
    expect((await row(b.id, "bad")).history).toHaveLength(2);
    // The address is corrected, and "try all again" picks up the new one.
    await systemQuery("update users set email='bad.fixed@msg.example.test' where id=$1", [users.bad.id]);
    expect(await messaging.retryBatch(o, { batchId: b.id, which: "failed" })).toEqual({ queued: 1, kept: 0 });
    await deliverDue();
    expect((await messaging.getBatch(o, b.id))).toMatchObject({ sent: 3, failed: 0, waiting: 0 });
    expect(await arrived(b.id)).toBe(3);
    expect(await messaging.retryBatch(o, { batchId: b.id, which: "failed" })).toEqual({ queued: 0, kept: 0 });
    await systemQuery("update users set email='bad+bounce@msg.example.test' where id=$1", [users.bad.id]);
  });

  it("one shared address doesn't stop the others from being tried again", async () => {
    await optIn("good", "+85512000101");
    await optIn("bad", "+85512990001");
    await optIn("lost", "+85513990001");
    const b = await send({ channels: ["message"] });
    await deliverDue();
    expect(await messaging.getBatch(await as("owner"), b.id)).toMatchObject({ sent: 1, failed: 2 });
    await optIn("bad", "+85512000101");
    await optIn("lost", "+85512000102");
    expect(await messaging.retryBatch(await as("owner"), { batchId: b.id, which: "failed" })).toEqual({ queued: 1, kept: 1 });
    await deliverDue();
    expect(await arrived(b.id)).toBe(2);
    await systemQuery("update contact_preferences set message_enabled=false, message_address=null, message_verified_at=null");
  });

  it("an uncertain delivery needs its own confirmation", async () => {
    let calls = 0;
    const plain: DeliveryProvider = { name: "plain", idempotent: false, simulated: true, send: async () => (++calls <= 3 ? { outcome: "unknown", reason: "no_response" } : { outcome: "accepted", ref: "r" }) };
    const b = await send();
    await deliverDue({ provider: plain });
    const o = await as("owner");
    expect(await messaging.getBatch(o, b.id)).toMatchObject({ uncertain: 3, failed: 0 });
    const d = await row(b.id, "good");
    await expectCode(messaging.retryDelivery(o, { deliveryId: d.id }), "conflict");
    await expectCode(messaging.retryBatch(o, { batchId: b.id, which: "uncertain" }), "conflict");
    expect(await messaging.retryBatch(o, { batchId: b.id, which: "failed" })).toEqual({ queued: 0, kept: 0 });
    expect(await messaging.retryDelivery(o, { deliveryId: d.id, acceptDuplicate: "true" })).toEqual({ queued: 1, kept: 0 });
    expect(await messaging.retryBatch(o, { batchId: b.id, which: "uncertain", acceptDuplicate: "true" })).toEqual({ queued: 2, kept: 0 });
    await deliverDue({ provider: plain });
    expect(await messaging.getBatch(o, b.id)).toMatchObject({ uncertain: 0, sent: 3 });
  });

  it("cancelling stops what is waiting and says what can't be recalled", async () => {
    const b = await send();
    await deliverDue(); // good sent, bad failed, lost delivered but unanswered
    const o = await as("owner");
    expect(await messaging.cancelBatch(o, b.id)).toEqual({ cancelled: 0, sent: 1, uncertain: 1 });
    expect(await messaging.cancelBatch(o, b.id)).toEqual({ cancelled: 0, sent: 1, uncertain: 1 });
    const fresh = await send();
    expect(await messaging.cancelBatch(o, fresh.id)).toEqual({ cancelled: 3, sent: 0, uncertain: 0 });
    await deliverDue({ now: at(9999) });
    expect([await arrived(fresh.id), await arrived(b.id)]).toEqual([0, 2]);
    await expectCode(messaging.retryBatch(o, { batchId: b.id, which: "failed" }), "conflict");
    await expectCode(messaging.retryDelivery(o, { deliveryId: (await row(b.id, "bad")).id }), "conflict");
  });

  it("turning a channel off before sending is respected", async () => {
    const b = await send();
    await messaging.setMyEmail(await as("good"), false);
    await deliverDue();
    expect(await row(b.id, "good")).toMatchObject({ status: "skipped", reason: "email_off", attempts: 0 });
    await messaging.setMyEmail(await as("good"), true);
  });
});

describe("notices", () => {
  const notice = async (template: string, who = "bad") => {
    const o = await as("owner");
    await ctxTx(o, (tx) => notifyUsers(tx, o, { userIds: [users[who].id], template, params: { title: "Private title", number: "HELP-1", section: "7A" }, linkPath: "/inbox", dedupeKey: randomUUID() }));
    return (await systemQuery<{ id: string }>("select id from message_batches order by created_at desc limit 1"))[0].id;
  };
  it("show totals only: no names, addresses, details or sender", async () => {
    const id = await notice("gradebook.notify");
    await deliverDue();
    const o = await as("owner");
    const [b] = (await messaging.listBatches(o, { kind: "notice" })).rows;
    expect(b).toMatchObject({ id, kind: "notice", template_key: "gradebook.notify", failed: 1, author: null, subject: null });
    const v = await messaging.getBatch(o, id);
    expect(v.audience).toBeNull();
    expect(JSON.stringify([b, v])).not.toMatch(/Private title|7A|bad|@|inbox/);
    await expectCode(messaging.listDeliveries(o, id), "not_found");
    const [d] = await systemQuery<{ id: string }>("select id from message_deliveries where batch_id=$1 and status='failed'", [id]);
    await expectCode(messaging.retryDelivery(o, { deliveryId: d.id }), "not_found");
    await expectCode(messaging.cancelBatch(o, id), "conflict");
    expect(await messaging.retryBatch(o, { batchId: id, which: "failed" })).toEqual({ queued: 1, kept: 0 });
    expect((await messaging.listBatches(o, { kind: "broadcast" })).total).toBe(0);
  });

  it("about help requests are never listed, so a confidential request stays unknown", async () => {
    const o = await as("owner");
    const person = (await createEmployee(o, { employeeNumber: "E-1", displayName: "counsel", jobTitle: "Post", isEducator: false, email: "", startDate: "2026-09-01" })).personId;
    users.counsel = await makeUser("counsel", "counsel+bounce@msg.example.test");
    const { link } = await createInvitation(o, { email: users.counsel.email, role: "staff", personId: person });
    await acceptInvitation(users.counsel, link.split("/").pop()!);
    const topic = (await createTopic(o, { name: "In confidence", confidential: true })).id;
    await addTopicAgent(o, { topicId: topic, personId: person });
    const r = await createRequest(await as("good"), { topicId: topic, subject: "Hidden", body: "Hidden", requestKey: randomUUID() });
    const batches = await systemQuery<{ id: string }>("select id from message_batches where template_key like 'help.%'");
    expect(batches).toHaveLength(1);
    // While all is well there is nothing to see at all.
    expect(await messaging.listBatches(o)).toMatchObject({ rows: [], total: 0, helpNotices: null });
    await deliverDue();
    const list = await messaging.listBatches(o);
    expect(list).toEqual({ rows: [], total: 0, page: 1, pageSize: 50, helpNotices: { failed: 1, uncertain: 0 } });
    expect(JSON.stringify(list)).not.toContain(r.number);
    await expectCode(messaging.getBatch(o, batches[0].id), "not_found");
    await expectCode(messaging.listDeliveries(o, batches[0].id), "not_found");
    await expectCode(messaging.retryBatch(o, { batchId: batches[0].id, which: "failed" }), "not_found");
    const [d] = await systemQuery<{ id: string }>("select id from message_deliveries where status='failed'");
    await expectCode(messaging.retryDelivery(o, { deliveryId: d.id }), "not_found");
    // Not even to the person whose reply caused it, or to a campus-limited manager.
    expect((await messaging.listBatches(await as("northdir"))).helpNotices).toBeNull();
    await expectCode(messaging.retryHelpNotices(await as("northdir"), { which: "failed" }), "not_found");
    await expectCode(messaging.retryHelpNotices(o, { which: "uncertain" }), "conflict");
    expect(await messaging.retryHelpNotices(o, { which: "failed" })).toEqual({ queued: 1, kept: 0 });
  });
});

describe("my notifications", () => {
  const phone = "+85512345678";
  const lastCode = async (to = phone) => (await systemQuery<{ body: string }>("select body from dev_outbox where channel='message' and to_email=$1 order by created_at desc limit 1", [to]))[0]?.body.match(/\d{6}/)?.[0];
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  const problem = async (p: Promise<unknown>) => ((await expectCode(p, "validation")) as { fields: Record<string, string> }).fields.code;
  const reset = () => Promise.all([systemQuery("delete from contact_verifications"), systemQuery("delete from contact_preferences where user_id=$1", [users.good.id]), systemQuery("delete from contact_consent_events")]);

  it("phone messages start off and need the person's own code", async () => {
    await reset();
    const me = await as("good");
    expect(await messaging.getMyPreferences(me)).toMatchObject({ emailEnabled: true, messageEnabled: false, phone: null, history: [] });
    await expectCode(messaging.setMyMessages(me, true), "conflict");
    for (const bad of ["012345678", "+0123456789", "+855abc", "", "+1234567890123456"]) await expectCode(messaging.requestPhoneCode(me, { phone: bad }), "validation");
    const log = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    expect(await messaging.requestPhoneCode(me, { phone: "+855 12-345 (678)" })).toBeUndefined();
    const code = (await lastCode())!;
    expect(code).toMatch(/^\d{6}$/);
    const [v] = await systemQuery<{ code_hash: string; mins: number }>("select code_hash, extract(epoch from expires_at-created_at)/60 as mins from contact_verifications");
    expect(v.code_hash).not.toContain(code);
    expect(Math.round(Number(v.mins))).toBe(10);
    expect(JSON.stringify(await messaging.getMyPreferences(me))).not.toContain(code);
    expect(log.flatMap((s) => s.mock.calls)).toEqual([]);
    expect(await messaging.getMyPreferences(me)).toMatchObject({ phone, phoneConfirmed: false, messageEnabled: false, codeWaiting: true });
    // Someone else can't use it.
    expect(await problem(messaging.confirmPhoneCode(await as("lost"), { code }))).toBe("messaging.error.noCode");
    expect(await problem(messaging.confirmPhoneCode(me, { code: wrong(code) }))).toBe("messaging.error.codeWrong");
    expect(await problem(messaging.confirmPhoneCode(me, { code: "12" }))).toBe("messaging.error.codeFormat");
    await messaging.confirmPhoneCode(me, { code: `${code.slice(0, 3)} ${code.slice(3)}` });
    expect(await messaging.getMyPreferences(me)).toMatchObject({ messageEnabled: true, phoneConfirmed: true, codeWaiting: false, history: [{ channel: "message", action: "opted_in" }] });
    expect(await problem(messaging.confirmPhoneCode(me, { code }))).toBe("messaging.error.noCode");
    // The choice belongs to this institution only.
    expect(await systemQuery("select 1 from contact_preferences where user_id=$1", [users.good.id])).toHaveLength(1);
  });

  it("off works at once, and on again needs no new code for the same number", async () => {
    const me = await as("good");
    await messaging.setMyMessages(me, false);
    await messaging.setMyMessages(me, false);
    expect((await messaging.getMyPreferences(me)).messageEnabled).toBe(false);
    await messaging.setMyMessages(me, true);
    expect((await messaging.getMyPreferences(me)).history.map((h) => h.action)).toEqual(["opted_in", "opted_out", "opted_in"]);
  });

  it("another number turns messages off until it is confirmed", async () => {
    const me = await as("good");
    await messaging.requestPhoneCode(me, { phone: "+85598765432" });
    expect(await messaging.getMyPreferences(me)).toMatchObject({ messageEnabled: false, phoneConfirmed: false, phone: "+85598765432" });
    await expectCode(messaging.setMyMessages(me, true), "conflict");
    await messaging.confirmPhoneCode(me, { code: await lastCode("+85598765432") });
    expect((await messaging.getMyPreferences(me)).messageEnabled).toBe(true);
    await messaging.forgetMyPhone(me);
    expect(await messaging.getMyPreferences(me)).toMatchObject({ phone: null, messageEnabled: false, phoneConfirmed: false });
    expect(JSON.stringify(await systemQuery("select * from contact_consent_events"))).not.toContain("+855");
  });

  it("refuses expired, replaced and over-tried codes", async () => {
    await reset();
    const me = await as("good");
    await messaging.requestPhoneCode(me, { phone });
    const old = (await lastCode())!;
    await systemQuery("update contact_verifications set expires_at=now()-interval '1 second'");
    expect(await problem(messaging.confirmPhoneCode(me, { code: old }))).toBe("messaging.error.codeExpired");
    await messaging.requestPhoneCode(me, { phone });
    const replaced = (await lastCode())!;
    await messaging.requestPhoneCode(me, { phone });
    const code = (await lastCode())!;
    if (replaced !== code) expect(await problem(messaging.confirmPhoneCode(me, { code: replaced }))).toBe("messaging.error.codeWrong");
    await systemQuery("update contact_verifications set failed_attempts=0");
    for (let i = 1; i <= 5; i++) expect(await problem(messaging.confirmPhoneCode(me, { code: wrong(code) }))).toBe(i < 5 ? "messaging.error.codeWrong" : "messaging.error.codeTooMany");
    expect(await problem(messaging.confirmPhoneCode(me, { code }))).toBe("messaging.error.codeTooMany");
    expect((await messaging.getMyPreferences(me)).messageEnabled).toBe(false);
  });

  it("limits codes per person and per number", async () => {
    await reset();
    const me = await as("good");
    for (let i = 0; i < 5; i++) await messaging.requestPhoneCode(me, { phone: `+8551200030${i}` });
    await expectCode(messaging.requestPhoneCode(me, { phone: "+85512000309" }), "rate_limited");
    await systemQuery("delete from rate_limits");
    for (const who of ["good", "bad", "lost", "off", "unverified"]) await messaging.requestPhoneCode(await as(who), { phone });
    await expectCode(messaging.requestPhoneCode(await as("northdir"), { phone }), "rate_limited");
    expect(JSON.stringify(await systemQuery("select key from rate_limits"))).not.toContain("345678");
    await systemQuery("update contact_preferences set message_address=null");
  });

  it("says so when the number refuses the code, and keeps it usable after a lost answer", async () => {
    await reset();
    const me = await as("good");
    await expectCode(messaging.requestPhoneCode(me, { phone: "+85512340001" }), "conflict");
    expect((await messaging.getMyPreferences(me)).codeWaiting).toBe(false);
    await messaging.requestPhoneCode(me, { phone: "+85512340002" }); // busy twice, then accepted
    await messaging.requestPhoneCode(me, { phone: "+85512340003" }); // delivered, answer lost
    expect(await systemQuery("select 1 from dev_outbox where to_email='+85512340003'")).toHaveLength(1);
    await messaging.confirmPhoneCode(me, { code: await lastCode("+85512340003") });
    expect((await messaging.getMyPreferences(me)).messageEnabled).toBe(true);
  });

  it("no function can choose for someone else", async () => {
    await reset();
    const o = await as("owner");
    const other = { userId: users.good.id, user_id: users.good.id };
    await messaging.requestPhoneCode(o, { phone, ...other });
    await messaging.confirmPhoneCode(o, { code: await lastCode(), ...other });
    await messaging.setMyEmail(o, false);
    expect(await systemQuery("select 1 from contact_preferences where user_id=$1", [users.good.id])).toEqual([]);
    expect((await systemQuery<{ user_id: string }>("select distinct user_id from contact_consent_events")).map((e) => e.user_id)).toEqual([users.owner.id]);
    // Each takes the caller's context and at most their own input or an on/off choice.
    expect([messaging.setMyEmail, messaging.setMyMessages, messaging.forgetMyPhone, messaging.requestPhoneCode, messaging.confirmPhoneCode].map((f) => f.length)).toEqual([2, 2, 1, 2, 2]);
  });

  it("is simulated, and the provider says so", () => {
    expect(simulatedProvider.simulated).toBe(true);
    expect(currentProvider()).toBe(simulatedProvider);
  });
});

describe("demo data", () => {
  it("shows a message with sent, waiting, failed and skipped deliveries, and requests of every kind", async () => {
    const { seedMessaging } = await import("@/server/dev/seed-messaging");
    const { seedHelp } = await import("@/server/dev/seed-help");
    const { listQueue, listMyRequests } = await import("@/server/services/help");
    const o = await as("ownerB", "beta-msg");
    const people: Record<string, string> = {};
    for (const [who, role] of [["dirB", "director"], ["libB", "librarian"], ["regB", "registrar"], ["srvB", "services_officer"], ["hrB", "hr_officer"]]) {
      const email = `${who}@seed.example.test`;
      people[who] = (await createEmployee(o, { employeeNumber: who, displayName: who, jobTitle: "Post", isEducator: false, email, startDate: "2026-09-01" })).personId;
      users[who] = await makeUser(who, email);
      const { link } = await createInvitation(o, { email, role, personId: people[who] });
      await acceptInvitation(users[who], link.split("/").pop()!);
    }
    const c = (w: string) => as(w, "beta-msg");
    const ids = { owner: o, director: await c("dirB"), librarian: await c("libB"), registrar: await c("regB"), services: await c("srvB") };
    for (let i = 0; i < 2; i++) {
      await seedHelp(ids);
      await seedMessaging(ids);
    }
    const list = await messaging.listBatches(await c("dirB"), { kind: "broadcast" });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ sent: 5, waiting: 1, failed: 1, skipped: 1, uncertain: 0 });
    expect((await listQueue(await c("srvB"), { status: "all" })).rows.map((r) => r.status)).toEqual(["open", "in_progress", "resolved"]);
    expect((await listQueue(await c("regB"))).rows.map((r) => r.subject)).toEqual(["A private question"]);
    expect((await listMyRequests(await c("libB"))).total).toBe(3);
  });
});
