// The privacy page and terms, the clean-up they promise, and the operator's list before real schools join.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { makeUser } from "./helpers";
import { codeOf } from "./acceptance/helpers";
import { systemQuery } from "@/server/db";
import { LEGAL } from "@/app/(public)/legal-text";
import { tidySignIns } from "@/server/auth/tidy";
import { rateLimit } from "@/server/auth/rate-limit";
import { createSession, userForSessionToken, type UserRow } from "@/server/services/accounts";
import { liveChecks, paymentOverview, tryBakong, type LiveCheckId } from "@/server/services/live-check";
import { operatorContact } from "@/server/services/subscriptions";
import en from "../messages/en/subscription.json";

let operator: UserRow, owner: UserRow;
beforeAll(async () => {
  [operator, owner] = [await makeUser("Olive Operator"), await makeUser("Owen Owner")];
  await systemQuery("update users set is_platform_operator=true where id=$1", [operator.id]);
  operator = { ...operator, is_platform_operator: true };
});
afterEach(() => vi.unstubAllEnvs());

describe("privacy page and terms", () => {
  const facts = { trialDays: 30, graceDays: 14, hosted: true, email: true };
  it.each(["privacy", "terms"] as const)("%s says the same in both languages, part by part", (kind) => {
    const [e, k] = [LEGAL[kind].en(facts), LEGAL[kind].km(facts)];
    expect(k.map((p) => p.text.length)).toEqual(e.map((p) => p.text.length));
    for (const p of k) for (const x of [p.title, ...p.text]) expect(x).toMatch(/[\u1780-\u17ff]/);
  });

  it("shows the real numbers and the real place", () => {
    for (const l of ["en", "km"] as const) {
      expect(JSON.stringify(LEGAL.terms[l]({ ...facts, trialDays: 77, graceDays: 9 }))).toMatch(/77.*9/s);
      expect(JSON.stringify(LEGAL.privacy[l](facts))).toContain("Supabase");
      expect(JSON.stringify(LEGAL.privacy[l]({ ...facts, hosted: false }))).not.toContain("Supabase");
    }
  });

  it("names every cookie the program sets", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const code = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !f.includes("legal-text")).map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
    const cookies = new Set(code.match(/\btd_[a-z_]+\b/g));
    expect(cookies.size).toBeGreaterThan(3);
    for (const l of ["en", "km"] as const) for (const c of cookies) expect(JSON.stringify(LEGAL.privacy[l](facts))).toContain(c);
  });
});

describe("clean-up of sign-in data", () => {
  it("removes old counters, sign-ins and links, and keeps the ones in use", async () => {
    await rateLimit("signin:203.0.113.7:old", 5, 60);
    await rateLimit("signin:203.0.113.7:new", 5, 60);
    await systemQuery("update rate_limits set window_start = now() - interval '25 hours' where key like '%:old'");
    const [open, ended, recent] = [await createSession(owner.id), await createSession(owner.id), await createSession(owner.id)];
    const ids = async () => (await systemQuery<{ id: string }>("select id from auth_sessions where user_id=$1", [owner.id])).map((r) => r.id);
    const { hashToken } = await import("@/server/auth/password");
    await systemQuery("update auth_sessions set revoked_at = now() - interval '31 days' where id=$1", [hashToken(ended)]);
    await systemQuery("update auth_sessions set revoked_at = now() - interval '2 days' where id=$1", [hashToken(recent)]);
    await systemQuery("insert into auth_tokens (user_id, kind, token_hash, expires_at) values ($1,'verify_email','go-live-old', now() - interval '31 days'), ($1,'verify_email','go-live-new', now() + interval '1 day')", [owner.id]);
    await tidySignIns();
    expect((await systemQuery<{ key: string }>("select key from rate_limits where key like 'signin:203%'")).map((r) => r.key)).toEqual(["signin:203.0.113.7:new"]);
    const left = await ids();
    expect(left).toContain(hashToken(open));
    expect(left).toContain(hashToken(recent));
    expect(left).not.toContain(hashToken(ended));
    expect((await userForSessionToken(open))?.id).toBe(owner.id);
    expect(await systemQuery("select token_hash from auth_tokens where token_hash like 'go-live-%'")).toEqual([{ token_hash: "go-live-new" }]);
  });
});

describe("ready for real schools?", () => {
  const states = async (reviewed = false) => Object.fromEntries((await liveChecks(operator, reviewed)).map((c) => [c.id, c.state])) as Record<LiveCheckId, string>;

  it("is for operators only", async () => {
    expect(await codeOf(liveChecks(owner, false))).toBe(await codeOf(liveChecks(null, false)));
    expect(await codeOf(liveChecks(owner, false))).toBeTruthy();
    expect(() => paymentOverview(owner)).toThrow();
    expect(await codeOf(tryBakong(owner))).toBe(await codeOf(liveChecks(owner, false)));
  });

  it("finds what is missing, and accepts it when it is there", async () => {
    vi.stubEnv("TAMDAN_DEMO_SITE", "1");
    vi.stubEnv("VERCEL", "1");
    expect(await states()).toMatchObject({ demo: "fix", demoData: "ok", address: "fix", secretKey: "fix", scheduler: "fix", operators: "fix", walls: "ok", files: "fix", seller: "fix", email: "fix", legal: "fix", backups: "look", payments: "ok" });

    vi.stubEnv("TAMDAN_DEMO_SITE", "");
    vi.stubEnv("APP_URL", "https://school.example");
    vi.stubEnv("TAMDAN_SECRET_KEY", "x".repeat(32));
    vi.stubEnv("CRON_SECRET", "y".repeat(16));
    vi.stubEnv("TAMDAN_FILES", "supabase");
    vi.stubEnv("TAMDAN_PAYMENTS_LIVE", "1");
    await systemQuery("insert into user_two_step (user_id, secret, confirmed_at) values ($1,'x',now())", [operator.id]);
    await systemQuery("update platform_settings set seller_name='Example Ltd', seller_details='1 Example Street'");
    expect(await states(true)).toMatchObject({ demo: "ok", address: "ok", secretKey: "ok", scheduler: "ok", operators: "ok", files: "ok", seller: "ok", legal: "ok", email: "fix", payments: "fix" });
    // Real payments are switched on, so everything they need must be there.
    for (const [k, v] of Object.entries({ BAKONG_API_URL: "https://bank.example", BAKONG_API_TOKEN: "t", TAMDAN_PAYMENTS_SCHOOLS: "school" })) vi.stubEnv(k, v);
    expect(await states(true)).toMatchObject({ payments: "look" });
    const ends = (days: number) => vi.stubEnv("BAKONG_API_TOKEN", `a.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + days * 86_400 })).toString("base64url")}.c`);
    for (const [days, problem] of [[30, null], [10, "tokenEnds"], [-1, "tokenEnded"]] as const) {
      ends(days);
      expect(paymentOverview(operator).problem).toBe(problem);
      expect(JSON.stringify(paymentOverview(operator))).not.toContain(process.env.BAKONG_API_TOKEN);
    }
    expect(await states(true)).toMatchObject({ payments: "fix" });
    expect(await operatorContact()).toEqual({ name: "Example Ltd", details: "1 Example Street" });
  });

  it("notices demo data and an open table", async () => {
    await makeUser("Dina Demo").then((u) => systemQuery("update users set email='go.live@demo.tamdan.test' where id=$1", [u.id]));
    await systemQuery("create table left_open (id int)");
    try {
      expect(await states()).toMatchObject({ demoData: "fix", walls: "fix" });
    } finally {
      await systemQuery("drop table left_open");
    }
  });

  it("has a name and an explanation for every line", async () => {
    for (const { id } of await liveChecks(operator, false)) for (const k of [id, `${id}How`]) expect(en.platform.ready, k).toHaveProperty(k);
  });
});
