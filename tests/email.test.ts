// Real email: off until every setting is there, and never for the demo. Nothing here talks to the email
// service: requests go to a stand-in.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { emailIsLive, emailSender, emailSettings, liveEmailSender, renderEmail } from "@/server/auth/email-service";
import { sendMail, sendQueuedMail, tidyMail } from "@/server/auth/mail";
import { systemQuery, systemTx } from "@/server/db";
import { deleteAccount } from "@/server/services/account-data";
import { requestPasswordReset, resetPassword, signIn, signUp, verifyEmail, type UserRow } from "@/server/services/accounts";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { emailOverview, liveChecks, tryEmail } from "@/server/services/live-check";
import * as messaging from "@/server/services/messaging";
import { deliverDue, type OutgoingMessage } from "@/server/services/messaging-core";
import { mailOwners } from "@/server/services/subscriptions";
import { ctxFor, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const KEY = "re_testonly_not_a_real_key";
const FROM = "TamDan <no-reply@school.example>";
const users: Record<string, UserRow> = {};
const on = () => {
  vi.stubEnv("TAMDAN_EMAIL_LIVE", "1");
  vi.stubEnv("RESEND_API_KEY", KEY);
  vi.stubEnv("EMAIL_FROM", FROM);
};
const answer = (status: number, body: unknown = { id: "49a3999c" }) => new Response(JSON.stringify(body), { status });
const service = (status = 200, body?: unknown) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(status, body));
type Sent = { to: string[]; from: string; subject: string; text: string; html: string };
const sentBy = (out: { mock: { calls: unknown[][] } }) => out.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as Sent);
const queue = () => systemQuery<{ to_email: string; status: string; reason: string | null; link: string | null; attempts: number }>("select to_email, status, reason, link, attempts from mail_queue order by created_at");
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

beforeAll(async () => {
  await freshDb();
  users.owner = await makeUser("owner", "owner@example.com");
  users.ana = await makeUser("ana", "ana@example.com");
  await makeInstitution(users.owner, "mail-a", "school", "Lotus School");
  await systemQuery(`update institutions set modules = modules || '{"messaging": true}'::jsonb`);
  await acceptInvitation(users.ana, tokenOf((await createInvitation(await ctxFor(users.owner, "mail-a"), { email: users.ana.email, role: "staff" })).link));
});
beforeEach(async () => {
  for (const t of ["message_attempts", "message_deliveries", "message_batches", "rate_limits", "dev_outbox", "mail_queue"]) await systemQuery(`delete from ${t}`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the switch", () => {
  it("needs all three settings in the right form, and never works on the demo site", () => {
    expect([emailIsLive(), liveEmailSender()]).toEqual([false, null]);
    on();
    expect(emailIsLive()).toBe(true);
    for (const from of ["", "TamDan", "TamDan <no-reply>", "a@b.example, c@d.example", "A\nBcc: x <a@b.example>"]) {
      vi.stubEnv("EMAIL_FROM", from);
      expect(emailSettings(), from).toBeNull();
    }
    vi.stubEnv("EMAIL_FROM", "no-reply@school.example");
    expect(emailIsLive()).toBe(true);
    vi.stubEnv("RESEND_API_KEY", "something else");
    expect(emailIsLive()).toBe(false);
    on();
    vi.stubEnv("TAMDAN_DEMO_SITE", "1");
    expect(emailIsLive()).toBe(false);
  });

  it("off: everything stays in the test inbox", async () => {
    const out = service();
    await sendMail("New@Example.com", "mail.reset.subject", "mail.reset.body", "http://localhost/reset?token=1");
    await sendQueuedMail();
    expect(out).not.toHaveBeenCalled();
    expect(await systemQuery("select to_email from dev_outbox")).toEqual([{ to_email: "new@example.com" }]);
    expect(await queue()).toEqual([]);
  });

  it("a wrong setting makes emails wait instead of pretending", async () => {
    on();
    vi.stubEnv("RESEND_API_KEY", "");
    await requestPasswordReset(users.ana.email);
    await sendQueuedMail();
    expect(await queue()).toMatchObject([{ status: "waiting", attempts: 0 }]);
    expect(await systemQuery("select 1 from dev_outbox")).toEqual([]);
  });

  it("demo people never get real email", async () => {
    on();
    const out = service();
    await sendMail("dina@demo.tamdan.test", "mail.reset.subject", "mail.reset.body");
    await sendQueuedMail();
    expect(out).not.toHaveBeenCalled();
    expect(await systemQuery("select 1 from dev_outbox")).toHaveLength(1);
  });
});

describe("emails about accounts", () => {
  beforeEach(on);

  it("lets a new person join: confirm the address, then reset the password", async () => {
    const out = service();
    await signUp({ displayName: "Nita", email: "nita@example.com", password: "correct-horse-battery", locale: "km" }, randomUUID());
    await sendQueuedMail();
    const [hello] = sentBy(out);
    expect(hello).toMatchObject({ to: ["nita@example.com"], from: FROM });
    expect(hello.subject).toMatch(/[\u1780-\u17ff]/);
    expect(await verifyEmail(/token=([\w-]+)/.exec(hello.text)![1])).toBe(true);
    await requestPasswordReset("nita@example.com");
    await sendQueuedMail();
    await resetPassword(/token=([\w-]+)/.exec(sentBy(out)[1].text)![1], "another-long-password");
    expect((await signIn({ email: "nita@example.com", password: "another-long-password" })).token).toBeTruthy();
    // The one-time links don't stay behind.
    expect(await queue()).toMatchObject([{ status: "sent", link: null }, { status: "sent", link: null }]);
  });

  it("invites with the institution's name, in its language, without making a link of the name", async () => {
    await systemQuery("update institutions set name='Win at evil.example/x <b>', language='km' where slug='mail-a'");
    try {
      const out = service();
      const { link } = await createInvitation(await ctxFor(users.owner, "mail-a"), { email: "parent@example.com", role: "staff" });
      await sendQueuedMail();
      const [m] = sentBy(out);
      expect(m.subject).toContain("Win at evil example x b");
      expect(m.subject).toMatch(/[\u1780-\u17ff]/);
      expect(m.text).toContain(link);
      expect(m.text + m.html).not.toContain("evil.example");
    } finally {
      await systemQuery("update institutions set name='Lotus School', language='en' where slug='mail-a'");
    }
  });

  it("reaches owners from inside a saved change, and not when the change fails", async () => {
    const out = service();
    const [i] = await systemQuery<{ id: string }>("select id from institutions where slug='mail-a'");
    await systemTx((tx) => mailOwners(tx, i.id, "mail.verified", "settings"));
    await expect(systemTx(async (tx) => { await mailOwners(tx, i.id, "mail.subGrace", "subscription"); throw new Error("no"); })).rejects.toThrow("no");
    await sendQueuedMail();
    expect(sentBy(out).map((m) => m.to)).toEqual([["owner@example.com"]]);
  });

  it("tries again after a problem with the same key, and sends once", async () => {
    await sendMail(users.ana.email, "mail.verify.subject", "mail.verify.body", "https://x.example/verify?token=1");
    const out = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(answer(429, { name: "daily_quota_exceeded" })).mockImplementation(async () => answer(200));
    await sendQueuedMail();
    await sendQueuedMail();
    expect(out).toHaveBeenCalledTimes(1);
    await sendQueuedMail({ now: later(3) });
    expect(await queue()).toMatchObject([{ status: "waiting", attempts: 2, reason: "provider_unavailable" }]);
    await sendQueuedMail({ now: later(30) });
    await sendQueuedMail({ now: later(300) });
    expect(out).toHaveBeenCalledTimes(3);
    expect(new Set(out.mock.calls.map((c) => (c[1]!.headers as Record<string, string>)["Idempotency-Key"])).size).toBe(1);
    expect(await queue()).toMatchObject([{ status: "sent", link: null }]);
  });

  it("gives up on a refused address and on a link that no longer works", async () => {
    const out = service(422, { name: "invalid_parameter" });
    await sendMail("bad@example.com", "mail.verify.subject", "mail.verify.body", "https://x.example/1");
    await sendQueuedMail();
    await requestPasswordReset(users.ana.email);
    await sendQueuedMail({ now: later(61) });
    expect(out).toHaveBeenCalledTimes(1);
    expect(await queue()).toMatchObject([{ status: "failed", reason: "address_rejected", link: null }, { status: "failed", reason: "too_late", link: null }]);
  });

  it("two servers at once send each email once", async () => {
    for (let i = 0; i < 6; i++) await sendMail(`p${i}@example.com`, "mail.verify.subject", "mail.verify.body");
    const out = service();
    await Promise.all([sendQueuedMail(), sendQueuedMail(), sendQueuedMail()]);
    expect(sentBy(out).map((m) => m.to[0]).sort()).toEqual([0, 1, 2, 3, 4, 5].map((i) => `p${i}@example.com`));
  });

  it("can't be used to flood an address", async () => {
    for (let i = 0; i < 8; i++) await sendMail("victim@example.com", "mail.existingAccount.subject", "mail.existingAccount.body");
    expect(await queue()).toHaveLength(5);
  });

  it("forgets emails with the account, and all of them after 30 days", async () => {
    const u = await makeUser("leaver", "leaver@example.com");
    await requestPasswordReset(u.email);
    await systemQuery("insert into mail_queue (to_email, locale, subject, body, give_up_at, created_at) values ('old@example.com','en','a','b',now(),now() - interval '31 days')");
    await tidyMail();
    expect((await queue()).map((m) => m.to_email)).not.toContain("old@example.com");
    expect((await queue()).map((m) => m.to_email)).toContain("leaver@example.com");
    await deleteAccount(u.id, { password: "correct-horse-battery", code: "" });
    expect((await queue()).map((m) => m.to_email)).not.toContain("leaver@example.com");
  });
});

describe("messages of a school", () => {
  const send = async () =>
    messaging.sendBroadcast(await ctxFor(users.owner, "mail-a"), { channels: ["email"], audience: { campusIds: [], sectionIds: [], roles: ["staff"] }, subject: "Road <closed>", body: "Use the east gate.", requestKey: randomUUID() });
  const row = async () => (await systemQuery<{ status: string; provider: string; reason: string | null }>("select status, provider, reason from message_deliveries"))[0];

  it("go out for real, with what people typed shown as text", async () => {
    on();
    const out = service();
    await send();
    await deliverDue();
    const [m] = sentBy(out);
    expect(m).toMatchObject({ to: ["ana@example.com"], subject: "Road <closed>" });
    expect(m.html).not.toContain("<closed>");
    expect(m.text).toContain("Lotus School");
    expect(await row()).toMatchObject({ status: "sent", provider: "resend" });
    expect(await systemQuery("select 1 from dev_outbox")).toEqual([]);
  });

  it("stay here for a demo institution", async () => {
    on();
    const out = service();
    await systemQuery("update institutions set is_demo=true where slug='mail-a'");
    try {
      await send();
      await deliverDue();
      expect(out).not.toHaveBeenCalled();
      expect(await row()).toMatchObject({ status: "sent", provider: "simulated" });
    } finally {
      await systemQuery("update institutions set is_demo=false where slug='mail-a'");
    }
  });

  it("wait while a setting is wrong", async () => {
    on();
    vi.stubEnv("EMAIL_FROM", "");
    const out = service();
    await send();
    await deliverDue();
    expect(out).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ status: "queued", reason: "provider_unavailable" });
  });
});

describe("the email service", () => {
  const message = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({ idempotencyKey: "k1", attempt: 1, channel: "email", to: "a@example.com", subject: "Hello", body: "Text", link: "https://x.example/w/a?b=1&c=2", locale: "en", ...over });
  const s = { key: KEY, from: FROM };

  it("gets what its interface asks for", async () => {
    const out = vi.fn(async () => answer(200));
    expect(await emailSender(s, out as never).send(message())).toEqual({ outcome: "accepted", ref: "re-49a3999c" });
    const [url, init] = out.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const h = init.headers as Record<string, string>;
    expect(h).toMatchObject({ Authorization: `Bearer ${KEY}`, "User-Agent": "TamDan/1.0" });
    expect(h["Idempotency-Key"].length).toBeLessThanOrEqual(256);
    await emailSender(s, out as never).send(message({ to: "b@example.com" }));
    expect((out.mock.calls[1] as unknown as [string, RequestInit])[1].headers).not.toMatchObject({ "Idempotency-Key": h["Idempotency-Key"] });
  });

  it.each([
    [400, "permanent"],
    [422, "permanent"],
    [401, "temporary"],
    [403, "temporary"],
    [409, "temporary"],
    [429, "temporary"],
    [500, "unknown"],
    [503, "unknown"],
  ])("understands a refusal (%i) and logs no address", async (status, outcome) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await emailSender(s, (async () => answer(status, { name: "validation_error", message: "a@example.com is wrong" })) as never).send(message());
    expect(r.outcome).toBe(outcome);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/example\.com|re_/);
  });

  it("draws a safe email in both languages", () => {
    for (const locale of ["en", "km"] as const) {
      const m = renderEmail({ subject: 'A "<script>"\nB', body: "<img src=x> & more", link: "https://x.example/?a=1&b=2", locale });
      expect(m.subject).toBe('A "<script>" B');
      expect(m.html).not.toMatch(/<script|<img/);
      expect(m.html).toContain(`lang="${locale}"`);
    }
    const order = renderEmail({ subject: "a", body: "Main\n\nMore\n\nSmall print", link: "https://x.example/go", locale: "en" }).html;
    expect(["Main", "More", "/go", "Small print"].map((x) => order.indexOf(x))).toEqual(["Main", "More", "/go", "Small print"].map((x) => order.indexOf(x)).sort((a, b) => a - b));
    expect(renderEmail({ subject: "a", body: "b", link: "javascript:alert(1)", locale: "en" }).html).not.toContain("javascript");
  });
});

describe("for the operator", () => {
  it("shows the state and sends a test to their own address only", async () => {
    await systemQuery("update users set is_platform_operator=true where id=$1", [users.owner.id]);
    const op = { ...users.owner, is_platform_operator: true };
    await expect(tryEmail(users.ana, "en")).rejects.toThrow();
    expect(await tryEmail(op, "en")).toEqual({ result: "off" });
    expect((await liveChecks(op, false)).find((c) => c.id === "email")!.state).toBe("fix");
    on();
    const out = service();
    expect(await tryEmail(op, "km")).toEqual({ result: "sent" });
    expect(sentBy(out).map((m) => m.to)).toEqual([["owner@example.com"]]);
    expect((await liveChecks(op, false)).find((c) => c.id === "email")!.state).toBe("look");
    const o = await emailOverview(op);
    expect(o).toEqual({ on: true, from: FROM, waiting: 0, failed: 0 });
    service(403, { name: "validation_error" });
    expect(await tryEmail(op, "en")).toEqual({ result: "refused" });
  });
});
