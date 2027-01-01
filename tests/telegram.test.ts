// Telegram: a person connects their own chat, and real messages need the owner's switch.
// Nothing here talks to Telegram: requests go to a stand-in.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { POST } from "@/app/api/telegram/route";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { copyOfAccount } from "@/server/services/account-data";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { endMembership, listMembers } from "@/server/services/members";
import * as messaging from "@/server/services/messaging";
import { channelsOf, deliverDue, type OutgoingMessage } from "@/server/services/messaging-core";
import { disconnectTelegram, forgetChat, handleTelegram, isFromTelegram, pretendTelegram, startTelegramLink, telegramMode, telegramSender } from "@/server/services/telegram";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const TOKEN = "123456789:test-only-not-a-real-bot-token";
const SECRET = "test-only-webhook-secret-0001";
const users: Record<string, UserRow> = {};
const as = (who: string, slug = "tg-a") => ctxFor(users[who], slug);
const live = () => {
  vi.stubEnv("TAMDAN_TELEGRAM_LIVE", "1");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", TOKEN);
  vi.stubEnv("TELEGRAM_BOT_NAME", "TamDanTestBot");
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", SECRET);
};
const wrote = (chat: number, text: string, type = "private", lang = "en") => handleTelegram({ update_id: 1, message: { message_id: 1, chat: { id: chat, type }, from: { id: chat, language_code: lang, first_name: "Kept Nowhere" }, text } });
const linkOf = async (who: string, slug = "tg-a") => new URL((await startTelegramLink(await as(who, slug))).url).searchParams.get("start")!;
const chatOf = async (who: string, slug = "tg-a") =>
  (await systemQuery<{ c: string | null }>("select p.telegram_chat_id as c from contact_preferences p join institutions i on i.id=p.institution_id where p.user_id=$1 and i.slug=$2", [users[who].id, slug]))[0]?.c ?? null;
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const send = async (over: Record<string, unknown> = {}) =>
  messaging.sendBroadcast(await as("owner"), { channels: ["telegram"], audience: { campusIds: [], sectionIds: [], roles: ["staff"] }, subject: "Road closed", body: "Use the east gate.", requestKey: randomUUID(), ...over });
const rows = async (batch: string) => Object.fromEntries((await messaging.listDeliveries(await as("owner"), batch)).rows.map((r) => [r.name, r]));

beforeAll(async () => {
  await freshDb();
  users.owner = await makeUser("owner");
  await makeInstitution(users.owner, "tg-a");
  await makeInstitution(users.owner, "tg-b");
  await systemQuery(`update institutions set modules = modules || '{"messaging": true}'::jsonb`);
  for (const who of ["ana", "ben", "gone"]) {
    users[who] = await makeUser(who);
    for (const slug of ["tg-a", "tg-b"]) await acceptInvitation(users[who], tokenOf((await createInvitation(await as("owner", slug), { email: users[who].email, role: "staff" })).link));
  }
});
beforeEach(async () => {
  for (const t of ["message_attempts", "message_deliveries", "message_batches", "rate_limits", "telegram_links", "contact_consent_events", "contact_preferences", "dev_outbox"]) await systemQuery(`delete from ${t}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("real messages are off", () => {
  it("until every setting is there, and always for demo institutions", () => {
    expect([telegramMode(false), telegramMode(true)]).toEqual(["simulated", "simulated"]);
    vi.stubEnv("NODE_ENV", "production");
    // A real school on a real server is never told that Telegram works while it doesn't.
    expect([telegramMode(false), telegramMode(true)]).toEqual([null, "simulated"]);
    expect(channelsOf({ is_demo: false })).toEqual(["email", "message"]);
    live();
    expect([telegramMode(false), telegramMode(true)]).toEqual(["telegram", "simulated"]);
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "short");
    expect(telegramMode(false)).toBeNull();
  });

  it("can't be chosen or connected where it doesn't work", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expectCode(send(), "validation");
    await expectCode(pretendTelegram(await as("ana")), "conflict");
    await expectCode(startTelegramLink(await as("ana")), "conflict");
  });

  it("in test mode nothing leaves TamDan", async () => {
    const out = vi.spyOn(globalThis, "fetch");
    await expectCode(startTelegramLink(await as("ana")), "conflict");
    await pretendTelegram(await as("ana"));
    const b = await send();
    await deliverDue();
    expect((await rows(b.id)).ana).toMatchObject({ status: "sent", channel: "telegram" });
    expect((await rows(b.id)).ben).toMatchObject({ status: "skipped", reason: "telegram_not_connected" });
    expect(await systemQuery("select channel from dev_outbox where channel='telegram'")).toHaveLength(1);
    expect(out).not.toHaveBeenCalled();
  });

  it("a demo institution's messages stay here even when the switch is on", async () => {
    await systemQuery("update institutions set is_demo=true where slug='tg-a'");
    try {
      live();
      const out = vi.spyOn(globalThis, "fetch");
      await expectCode(startTelegramLink(await as("ana")), "conflict");
      await pretendTelegram(await as("ana"));
      await send();
      await deliverDue();
      expect(out).not.toHaveBeenCalled();
      expect(await systemQuery("select 1 from dev_outbox where channel='telegram'")).toHaveLength(1);
    } finally {
      await systemQuery("update institutions set is_demo=false where slug='tg-a'");
    }
  });
});

describe("connecting", () => {
  beforeEach(live);

  it("links the chat that opened the person's own link, in that institution only", async () => {
    const t = await linkOf("ana");
    expect(t.length).toBeLessThanOrEqual(64);
    expect(await systemQuery("select 1 from telegram_links where token_hash=$1", [t])).toEqual([]);
    const r = await wrote(5001, `/start ${t}`);
    expect(r).toMatchObject({ method: "sendMessage", chat_id: "5001" });
    expect(r!.text).toContain("Connected");
    expect(r!.text).toContain("Test tg-a");
    expect(r!.text).not.toContain("ana");
    expect([await chatOf("ana"), await chatOf("ana", "tg-b"), await chatOf("ben")]).toEqual(["5001", null, null]);
    expect((await messaging.getMyPreferences(await as("ana"))).history[0]).toMatchObject({ channel: "telegram", action: "opted_in" });
    // The name Telegram sends along is not kept anywhere.
    expect(JSON.stringify(await systemQuery("select * from contact_preferences"))).not.toContain("Kept Nowhere");
    expect(JSON.stringify(await copyOfAccount(users.ana.id))).toContain("5001");
  });

  it("works once: a repeat from the same chat changes nothing, another chat gets nothing", async () => {
    const t = await linkOf("ana");
    await wrote(5001, `/start ${t}`);
    expect((await wrote(5001, `/start ${t}`))!.text).toContain("Connected");
    expect(await systemQuery("select 1 from contact_consent_events")).toHaveLength(1);
    expect((await wrote(6666, `/start ${t}`))!.text).toContain("no longer works");
    expect(await chatOf("ana")).toBe("5001");
  });

  it("refuses old, replaced and invented links, and people who left", async () => {
    const first = await linkOf("ana");
    const second = await linkOf("ana");
    for (const bad of [first, "x".repeat(43), "short", "' or 1=1 --"]) expect((await wrote(5002, `/start ${bad}`))!.text).toContain("no longer works");
    await systemQuery("update telegram_links set expires_at=now() - interval '1 second'");
    expect((await wrote(5002, `/start ${second}`))!.text).toContain("no longer works");
    const t = await linkOf("gone");
    const m = (await listMembers(await as("owner"))).find((x) => x.display_name === "gone")!;
    await endMembership(await as("owner"), m.membership_id);
    expect((await wrote(5003, `/start ${t}`))!.text).toContain("no longer works");
    expect(await systemQuery("select 1 from contact_preferences where telegram_chat_id is not null")).toEqual([]);
  });

  it("ignores groups and everything it doesn't know", async () => {
    const t = await linkOf("ana");
    expect(await wrote(-100200, `/start ${t}`, "supergroup")).toBeNull();
    expect(await wrote(5001, `/start ${t}`, "group")).toBeNull();
    for (const x of [null, 1, "x", {}, { message: {} }, { edited_message: {} }]) expect(await handleTelegram(x)).toBeNull();
    expect(await chatOf("ana")).toBeNull();
    expect((await wrote(5001, "hello"))!.text).toContain("Connect Telegram");
    expect((await wrote(5001, "សួស្តី", "private", "km"))!.text).toContain("ភ្ជាប់");
  });

  it("/stop and blocking the bot end it in every institution", async () => {
    for (const end of [() => wrote(5001, "/stop"), () => handleTelegram({ my_chat_member: { chat: { id: 5001, type: "private" }, new_chat_member: { status: "kicked" } } })]) {
      for (const slug of ["tg-a", "tg-b"]) await wrote(5001, `/start ${await linkOf("ana", slug)}`);
      await wrote(5009, `/start ${await linkOf("ben")}`);
      await end();
      expect([await chatOf("ana"), await chatOf("ana", "tg-b"), await chatOf("ben")]).toEqual([null, null, "5009"]);
    }
    expect((await wrote(5001, "/stop"))!.text).toContain("not connected");
  });

  it("a person disconnects only themselves", async () => {
    await wrote(5001, `/start ${await linkOf("ana")}`);
    await wrote(5009, `/start ${await linkOf("ben")}`);
    await disconnectTelegram(await as("ana"));
    expect([await chatOf("ana"), await chatOf("ben")]).toEqual([null, "5009"]);
    // No function takes another person's id.
    expect([startTelegramLink, pretendTelegram, disconnectTelegram].map((f) => f.length)).toEqual([1, 1, 1]);
  });
});

describe("the address Telegram calls", () => {
  const post = (body: string, secret?: string) => POST(new Request("https://x.test/api/telegram", { method: "POST", body, headers: secret ? { "X-Telegram-Bot-Api-Secret-Token": secret } : {} }));

  it("answers only to our secret", async () => {
    expect((await post("{}", SECRET)).status).toBe(404); // the switch is off
    live();
    for (const s of [undefined, "", "wrong", `${SECRET}x`]) expect((await post("{}", s)).status).toBe(404);
    expect(isFromTelegram(SECRET)).toBe(true);
    const r = await post(JSON.stringify({ message: { chat: { id: 1, type: "private" }, text: "hi" } }), SECRET);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ method: "sendMessage", chat_id: "1" });
    for (const junk of ["not json", "[]", "x".repeat(70_000)]) expect((await post(junk, SECRET)).status).toBe(200);
  });
});

describe("sending", () => {
  const message = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({ idempotencyKey: "k", attempt: 1, channel: "telegram", to: "5001", subject: "Title", body: "Text", link: "https://school.example/w/a/inbox", ...over });

  it("sends plain text with the link whole, and never leaks the token", async () => {
    const calls: [string, RequestInit][] = [];
    const s = telegramSender(TOKEN, (async (u: string, i: RequestInit) => (calls.push([u, i]), answer(200, { ok: true, result: { message_id: 7 } }))) as never);
    expect(await s.send(message({ body: "<b>x</b> ".repeat(900) }))).toEqual({ outcome: "accepted", ref: "tg-7" });
    const b = JSON.parse(calls[0][1].body as string);
    expect(b).toMatchObject({ chat_id: "5001", link_preview_options: { is_disabled: true } });
    expect(b).not.toHaveProperty("parse_mode");
    expect(b.text.length).toBeLessThanOrEqual(4096);
    expect(b.text.endsWith("https://school.example/w/a/inbox")).toBe(true);
    for (const f of [async () => { throw new Error(`fetch failed for bot${TOKEN}`); }, async () => answer(500, {}), async () => new Response("<html>", { status: 502 })])
      expect(JSON.stringify(await telegramSender(TOKEN, f as never).send(message()))).toBe('{"outcome":"unknown","reason":"no_response"}');
  });

  it.each([
    [403, "permanent"],
    [400, "permanent"],
    [429, "temporary"],
    [401, "temporary"],
  ])("understands a refusal (%i)", async (status, outcome) => {
    expect((await telegramSender(TOKEN, (async () => answer(status, { ok: false, error_code: status })) as never).send(message())).outcome).toBe(outcome);
  });

  it("reaches connected people for real, while email stays simulated", async () => {
    live();
    await wrote(5001, `/start ${await linkOf("ana")}`);
    const out = vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(200, { ok: true, result: { message_id: 1 } }));
    const b = await send({ channels: ["telegram", "email"] });
    await deliverDue();
    expect(out).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.mock.calls[0][1]!.body as string).chat_id).toBe("5001");
    const sent = await systemQuery<{ channel: string; provider: string }>("select distinct channel, provider from message_deliveries where batch_id=$1 and status='sent' order by channel", [b.id]);
    expect(sent).toEqual([{ channel: "email", provider: "simulated" }, { channel: "telegram", provider: "telegram" }]);
    const shown = (await messaging.listDeliveries(await as("owner"), b.id)).rows.find((r) => r.channel === "telegram" && r.status === "sent")!;
    expect(shown.address).toBe("•••001");
  });

  it("never sends again by itself after a lost answer", async () => {
    live();
    await wrote(5001, `/start ${await linkOf("ana")}`);
    const out = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("lost"));
    const b = await send();
    await deliverDue();
    await deliverDue({ now: new Date(Date.now() + 9e7) });
    expect(out).toHaveBeenCalledTimes(1);
    expect((await rows(b.id)).ana.status).toBe("uncertain");
  });

  it("after a stop of the server, sends what was surely not sent and asks about the rest", async () => {
    live();
    await wrote(5001, `/start ${await linkOf("ana")}`);
    await wrote(5009, `/start ${await linkOf("ben")}`);
    const out = vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(200, { ok: true, result: { message_id: 1 } }));
    const b = await send();
    await systemQuery("update message_deliveries set status='sending', provider='telegram', attempts=1, lease_until=now() - interval '1 minute' where status='queued'");
    await systemQuery("update message_deliveries set started_at=now() - interval '3 minutes' where user_id=$1", [users.ben.id]);
    await deliverDue();
    const r = await rows(b.id);
    expect([r.ana.status, r.ben.status]).toEqual(["sent", "uncertain"]);
    expect(out).toHaveBeenCalledTimes(1);
  });

  it("disconnects a person who blocked the bot", async () => {
    live();
    await wrote(5001, `/start ${await linkOf("ana")}`);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }));
    const b = await send();
    await deliverDue();
    expect((await rows(b.id)).ana).toMatchObject({ status: "failed", reason: "telegram_blocked" });
    expect(await chatOf("ana")).toBeNull();
    expect(await forgetChat("5001")).toBe(0);
  });

  it("waits when the switch is turned off after queueing", async () => {
    live();
    await wrote(5001, `/start ${await linkOf("ana")}`);
    const b = await send();
    vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "production");
    const out = vi.spyOn(globalThis, "fetch");
    await deliverDue();
    expect(out).not.toHaveBeenCalled();
    expect((await rows(b.id)).ana).toMatchObject({ status: "queued", reason: "provider_unavailable" });
    expect(await systemQuery("select 1 from dev_outbox where channel='telegram'")).toEqual([]);
  });
});
