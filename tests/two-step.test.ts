// Two-step sign-in: the codes themselves, every way in and out, and an institution's rule.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { systemQuery } from "@/server/db";
import { codeForStep, matchingStep, stepAt, toBase32 } from "@/server/auth/totp";
import { canKeepSecrets, open, seal } from "@/server/auth/secret-box";
import { completeSignIn, getUser, requestPasswordReset, resetPassword, signIn, userForSessionToken, type UserRow } from "@/server/services/accounts";
import { confirmTwoStep, finishSecondStep, hasTwoStep, newRecoveryCodes, setTwoStepRule, startTwoStep, turnOffTwoStep, twoStepBlocks, twoStepCoverage, twoStepState } from "@/server/services/two-step";
import { assertOperator } from "@/server/access/operator";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { ctxFor, expectCode, freshDb, latestLinkTo, makeInstitution, makeUser, tokenOf, tryCtx } from "./helpers";

const PW = "correct-horse-battery";
/** A code that hasn't been used yet: the clock moves on one step for every call. */
let clock = Date.now();
const next = (secret: string) => {
  clock += 30_000;
  vi.setSystemTime(clock);
  return codeForStep(secret, stepAt(clock));
};
/** The test inbox is read by time, and the clock stands still between codes. */
const later = () => vi.setSystemTime((clock += 1000));
async function turnOn(u: UserRow) {
  const { secret } = await startTwoStep(u, PW);
  return { secret, codes: await confirmTwoStep(u, next(secret)) };
}
const pending = async (u: UserRow) => (await signIn({ email: u.email, password: PW }, { ip: Math.random().toString() })).pending!;
/** The limits have their own test; here they would only get in the way. */
const forgetLimits = () => systemQuery("delete from rate_limits");

describe("codes", () => {
  it("are those of RFC 6238", () => {
    const secret = toBase32(Buffer.from("12345678901234567890"));
    // The last six digits of the SHA-1 examples in appendix B.
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const)
      expect(codeForStep(secret, stepAt(seconds * 1000))).toBe(code);
  });
  it("work one step early or late, and never twice", () => {
    const secret = toBase32(Buffer.from("12345678901234567890"));
    const now = 1_800_000_000_000;
    const s = stepAt(now);
    expect([-2, -1, 0, 1, 2].map((d) => matchingStep(secret, codeForStep(secret, s + d), 0, now))).toEqual([null, s - 1, s, s + 1, null]);
    expect(matchingStep(secret, codeForStep(secret, s), s, now)).toBeNull();
    for (const bad of ["", "12345", "1234567", "abcdef"]) expect(matchingStep(secret, bad, 0, now)).toBeNull();
  });
});

describe("keys at rest", () => {
  afterEach(() => void vi.unstubAllEnvs());
  it("can't be read without the key, moved to another account or changed", () => {
    const box = seal("SECRET", "a");
    expect(box).not.toContain("SECRET");
    expect(open(box, "a")).toBe("SECRET");
    expect(() => open(box, "b")).toThrow();
    expect(() => open(box.slice(0, -2) + (box.endsWith("AA") ? "BB" : "AA"), "a")).toThrow();
    vi.stubEnv("TAMDAN_SECRET_KEY", "x".repeat(32));
    expect(() => open(box, "a")).toThrow();
  });
  it("need a real key in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TAMDAN_SECRET_KEY", "short");
    expect(canKeepSecrets()).toBe(false);
    expect(() => seal("x", "a")).toThrow(/TAMDAN_SECRET_KEY/);
    vi.stubEnv("TAMDAN_SECRET_KEY", "x".repeat(32));
    expect(canKeepSecrets()).toBe(true);
  });
});

describe("two-step sign-in", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    await freshDb();
    return () => void vi.useRealTimers();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await forgetLimits();
  });

  it("needs the password to start and a right code to turn on; other devices are signed out", async () => {
    const u = await makeUser("Setup");
    const here = (await signIn({ email: u.email, password: PW })).token!;
    const other = (await signIn({ email: u.email, password: PW })).token!;
    const me = (await userForSessionToken(here))!;
    await expectCode(startTwoStep(me, "wrong"), "validation");
    const { secret, uri } = await startTwoStep(me, PW);
    expect(uri).toBe(`otpauth://totp/TamDan:${encodeURIComponent(u.email)}?secret=${secret}&issuer=TamDan`);
    expect((await systemQuery<{ secret: string }>("select secret from user_two_step where user_id=$1", [u.id]))[0].secret).not.toContain(secret);
    await expectCode(confirmTwoStep(me, "000000"), "validation");
    expect(await hasTwoStep(u.id)).toBe(false);
    expect((await signIn({ email: u.email, password: PW })).token).toBeTruthy(); // half a setup changes nothing
    const codes = await confirmTwoStep(me, next(secret));
    expect(new Set(codes).size).toBe(10);
    expect(codes.every((c) => /^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){2}$/.test(c))).toBe(true);
    expect(await userForSessionToken(here)).toMatchObject({ two_step: true });
    expect(await userForSessionToken(other)).toBeNull();
    await expectCode(startTwoStep(me, PW), "conflict");
    await expectCode(confirmTwoStep(me, next(secret)), "conflict");
  });

  it("gives no session for the password alone, and one for the right code", async () => {
    const u = await makeUser("Signs In");
    const { secret } = await turnOn(u);
    const first = await signIn({ email: u.email, password: PW });
    expect(first.token).toBeUndefined();
    expect(await userForSessionToken(first.pending)).toBeNull();
    await expectCode(finishSecondStep(undefined, next(secret)), "unauthenticated");
    await expectCode(completeSignIn(first.pending, "000000"), "validation");
    const code = next(secret);
    const { token } = await completeSignIn(first.pending, ` ${code.slice(0, 3)} ${code.slice(3)} `);
    expect((await userForSessionToken(token))?.id).toBe(u.id);
    await expectCode(completeSignIn(first.pending, next(secret)), "unauthenticated"); // the token is used up
    const again = await pending(u);
    await expectCode(completeSignIn(again, code), "validation"); // and so is the code
  });

  it("ends a sign-in after five wrong codes or ten minutes, and limits the tries of one account", async () => {
    const u = await makeUser("Guessed");
    const { secret } = await turnOn(u);
    await forgetLimits();
    const p = await pending(u);
    for (let i = 0; i < 4; i++) await expectCode(completeSignIn(p, "000000"), "validation");
    await expectCode(completeSignIn(p, "000000"), "unauthenticated");
    await expectCode(completeSignIn(p, next(secret)), "unauthenticated");
    await forgetLimits();
    const late = await pending(u);
    await systemQuery("update auth_tokens set expires_at=now() where user_id=$1 and used_at is null", [u.id]);
    await expectCode(completeSignIn(late, next(secret)), "unauthenticated");
    // Starting again with the password doesn't give more tries.
    for (let i = 0; i < 10; i++) await completeSignIn(await pending(u), "000000").catch(() => {});
    await expectCode(completeSignIn(await pending(u), next(secret)), "rate_limited");
  });

  it("lets a recovery code in once, and tells the owner of the account", async () => {
    const u = await makeUser("Lost Phone");
    const { secret, codes } = await turnOn(u);
    const typed = codes[0].toUpperCase().replace(/-/g, " ").replace(/0/g, "O").replace(/1/g, "l");
    expect((await completeSignIn(await pending(u), typed)).userId).toBe(u.id);
    expect((await twoStepState(u.id))?.codesLeft).toBe(9);
    expect((await systemQuery("select 1 from dev_outbox where to_email=$1 and subject='mail.recoveryCodeUsed.subject'", [u.email])).length).toBe(1);
    await expectCode(completeSignIn(await pending(u), codes[0]), "validation");
    const fresh = await newRecoveryCodes(u, next(secret));
    await expectCode(completeSignIn(await pending(u), codes[1]), "validation"); // new codes replace the old ones
    expect((await completeSignIn(await pending(u), fresh[0])).token).toBeTruthy();
  });

  it("one person's codes don't open another's account", async () => {
    const [a, b] = [await makeUser("Code A"), await makeUser("Code B")];
    const [ta] = [await turnOn(a), await turnOn(b)];
    await expectCode(completeSignIn(await pending(b), ta.codes[0]), "validation");
    await expectCode(completeSignIn(await pending(b), next(ta.secret)), "validation");
  });

  it("stays on after a password reset, which also ends a sign-in halfway through", async () => {
    const u = await makeUser("Resets");
    const { secret } = await turnOn(u);
    const p = await pending(u);
    later();
    await requestPasswordReset(u.email);
    await resetPassword(tokenOf(await latestLinkTo(u.email)), "another-long-password");
    await expectCode(completeSignIn(p, next(secret)), "unauthenticated");
    const r = await signIn({ email: u.email, password: "another-long-password" });
    expect([r.token, !!r.pending]).toEqual([undefined, true]);
  });

  it("turns off only with the password and a code", async () => {
    const u = await makeUser("Turns Off");
    const { secret } = await turnOn(u);
    await expectCode(turnOffTwoStep(u, { password: "wrong", code: next(secret) }), "validation");
    await expectCode(turnOffTwoStep(u, { password: PW, code: "000000" }), "validation");
    expect(await hasTwoStep(u.id)).toBe(true);
    await turnOffTwoStep(u, { password: PW, code: next(secret) });
    expect((await signIn({ email: u.email, password: PW })).token).toBeTruthy();
    expect(await systemQuery("select 1 from user_recovery_codes where user_id=$1", [u.id])).toEqual([]);
  });

  it("an institution can require it from those who manage records or money, and only from them", async () => {
    const owner = await makeUser("Rule Owner");
    await makeInstitution(owner, "rule-school");
    const join = async (name: string, role: string) => {
      const u = await makeUser(name);
      later();
      await createInvitation(await ctxFor(owner, "rule-school"), { email: u.email, role, campusId: null, personId: null });
      await acceptInvitation(u, tokenOf(await latestLinkTo(u.email)));
      return u;
    };
    const finance = await join("Rule Finance", "finance_officer");
    const teacher = await join("Rule Teacher", "teacher");
    await expectCode(setTwoStepRule(await ctxFor(finance, "rule-school"), true), "forbidden");
    await expectCode(setTwoStepRule(await ctxFor(owner, "rule-school"), true), "conflict"); // the owner first
    await turnOn(owner);
    await setTwoStepRule(await ctxFor(owner, "rule-school"), true);
    expect(await twoStepCoverage(await ctxFor(owner, "rule-school"))).toEqual({ on: 1, all: 2 });
    expect(await tryCtx(finance, "rule-school")).toBeNull();
    expect([await twoStepBlocks(finance.id, "rule-school"), await twoStepBlocks(teacher.id, "rule-school")]).toEqual([true, false]);
    expect(await tryCtx(teacher, "rule-school")).not.toBeNull();
    // Someone from elsewhere learns nothing about the rule.
    expect(await twoStepBlocks((await makeUser("Stranger")).id, "rule-school")).toBe(false);
    const { secret } = await turnOn(finance);
    expect(await tryCtx(finance, "rule-school")).not.toBeNull();
    await turnOffTwoStep(finance, { password: PW, code: next(secret) });
    expect(await tryCtx(finance, "rule-school")).toBeNull();
    await setTwoStepRule(await ctxFor(owner, "rule-school"), false);
    expect(await tryCtx(finance, "rule-school")).not.toBeNull();
  });

  it("is needed for the platform console in production, but not on the demo", async () => {
    const u = await makeUser("Operator");
    await systemQuery("update users set is_platform_operator=true where id=$1", [u.id]);
    const op = (await getUser(u.id))!;
    expect(() => assertOperator(op)).not.toThrow();
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertOperator(op)).toThrow("twoStep.error.needed");
    expect(() => assertOperator({ ...op, two_step: true })).not.toThrow();
    expect(() => assertOperator({ ...op, two_step: true, is_platform_operator: false })).toThrow("error.forbidden");
    vi.stubEnv("TAMDAN_DEMO_SITE", "1");
    expect(() => assertOperator(op)).not.toThrow();
  });

  it("can't be turned on or required on the demo, whose accounts are shared", async () => {
    const u = await makeUser("Visitor");
    await makeInstitution(u, "shared-school");
    const ctx = await ctxFor(u, "shared-school");
    vi.stubEnv("TAMDAN_DEMO_SITE", "1");
    await expectCode(startTwoStep(u, PW), "forbidden");
    await expectCode(setTwoStepRule(ctx, true), "forbidden");
  });

  it("is out of reach of workspace code", async () => {
    expect(await systemQuery("select table_name from information_schema.role_table_grants where grantee='tamdan_app' and table_name in ('user_two_step','user_recovery_codes','auth_tokens')")).toEqual([]);
  });
});
