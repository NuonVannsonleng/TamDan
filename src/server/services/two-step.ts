// Two-step sign-in: turning it on and off, checking codes, recovery codes, and an institution's rule.
// accounts.ts asks for the password; nobody gets a session here without a code.
import { randomBytes } from "node:crypto";
import { one, systemQuery, systemTx, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid } from "../errors";
import { appUrl, sendMail } from "../auth/mail";
import { hashToken, newToken, verifyPassword } from "../auth/password";
import { rateLimit } from "../auth/rate-limit";
import { canKeepSecrets, open, seal } from "../auth/secret-box";
import { matchingStep, newTotpSecret, totpUri } from "../auth/totp";
import { assertCan, ctxTx, type WorkspaceCtx } from "../access/context";
import { isDemoSite } from "../demo-site";
import type { Role } from "@/lib/permissions";
import { audit } from "./audit";

const RECOVERY_CODES = 10;
const TRIES = 5;
/** Roles that manage people, records or money. An institution's rule covers them. */
export const PROTECTED_ROLES: Role[] = ["owner", "director", "registrar", "hr_officer", "finance_officer"];

/** Why it can't be turned on here, or null. The demo's accounts are shared: one visitor would lock out the rest. */
export function twoStepClosed(): "demo" | "noKey" | null {
  return isDemoSite() ? "demo" : canKeepSecrets() ? null : "noKey";
}

export async function twoStepState(userId: string): Promise<{ since: Date; codesLeft: number } | null> {
  const [r] = await systemQuery<{ since: Date; codes_left: number }>(
    `select confirmed_at as since, (select count(*)::int from user_recovery_codes c where c.user_id = t.user_id and c.used_at is null) as codes_left
       from user_two_step t where user_id=$1 and confirmed_at is not null`,
    [userId],
  );
  return r ? { since: r.since, codesLeft: r.codes_left } : null;
}
export const hasTwoStep = async (userId: string) => (await twoStepState(userId)) !== null;

// ───────────── Codes ─────────────

const RECOVERY_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // no i, l, o, u: easy to misread
const newRecoveryCode = () => [...randomBytes(12)].map((b) => RECOVERY_ALPHABET[b & 31]).join("").replace(/(.{4})(?=.)/g, "$1-");
/** What people type: any case, with or without dashes, and o for 0 or l for 1. */
const cleanRecoveryCode = (s: string) => s.toLowerCase().replace(/[^0-9a-z]/g, "").replace(/o/g, "0").replace(/[il]/g, "1");

async function replaceRecoveryCodes(tx: Queryable, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  await tx.query("delete from user_recovery_codes where user_id=$1", [userId]);
  await tx.query("insert into user_recovery_codes (user_id, code_hash) select $1, unnest($2::text[])", [userId, codes.map((c) => hashToken(cleanRecoveryCode(c)))]);
  return codes;
}

/** Uses up a code of the app or a recovery code. Null when it is wrong, was used before, or two-step sign-in is off. */
async function useCode(tx: Queryable, userId: string, input: string): Promise<"app" | "recovery" | null> {
  const t = await one<{ secret: string; last_step: number }>(tx, "select secret, last_step from user_two_step where user_id=$1 and confirmed_at is not null for update", [userId]);
  if (!t) return null;
  const digits = input.replace(/\s/g, "");
  if (/^\d{6}$/.test(digits)) {
    const step = matchingStep(open(t.secret, userId), digits, t.last_step);
    if (step === null) return null;
    await tx.query("update user_two_step set last_step=$2 where user_id=$1", [userId, step]);
    return "app";
  }
  const r = await one(tx, "update user_recovery_codes set used_at=now() where user_id=$1 and code_hash=$2 and used_at is null returning user_id", [userId, hashToken(cleanRecoveryCode(input))]);
  return r ? "recovery" : null;
}

const limitCodes = (userId: string) => rateLimit(`two-step:${userId}`, 10, 900);

async function checkPassword(userId: string, password: string) {
  await rateLimit(`password:${userId}`, 10, 900);
  const [u] = await systemQuery<{ password_hash: string }>("select password_hash from users where id=$1", [userId]);
  if (!u || !(await verifyPassword(password, u.password_hash))) throw invalid({ password: "twoStep.error.password" });
}

/** Is it really them? For things that can't be undone. Call this before the transaction and confirmCode in it. */
export async function confirmPassword(userId: string, password: string) {
  await checkPassword(userId, password);
  await limitCodes(userId);
}
/** Asks for a code only when two-step sign-in is on. */
export async function confirmCode(tx: Queryable, userId: string, code: string) {
  if (!(await one(tx, "select 1 from user_two_step where user_id=$1 and confirmed_at is not null", [userId]))) return;
  if (!(await useCode(tx, userId, code))) throw invalid({ code: "twoStep.error.code" });
}

// ───────────── Turning it on and off ─────────────

export interface Person {
  id: string;
  email: string;
}

/** Asks for the password first, so someone at an unlocked computer can't lock the owner out. */
export async function startTwoStep(user: Person, password: string): Promise<{ secret: string; uri: string }> {
  const closed = twoStepClosed();
  if (closed) throw forbidden(`twoStep.error.${closed}`);
  await checkPassword(user.id, password);
  const secret = newTotpSecret();
  const [r] = await systemQuery(
    `insert into user_two_step (user_id, secret) values ($1,$2)
     on conflict (user_id) do update set secret=excluded.secret, created_at=now() where user_two_step.confirmed_at is null returning user_id`,
    [user.id, seal(secret, user.id)],
  );
  if (!r) throw conflict("twoStep.error.alreadyOn");
  return { secret, uri: totpUri(secret, user.email) };
}

/** The first code proves that the app works. Returns the recovery codes, which are never shown again. */
export async function confirmTwoStep(user: Person & { session_id?: string }, code: string): Promise<string[]> {
  await limitCodes(user.id);
  const codes = await systemTx(async (tx) => {
    const t = await one<{ secret: string }>(tx, "select secret from user_two_step where user_id=$1 and confirmed_at is null for update", [user.id]);
    if (!t) throw conflict("twoStep.error.startAgain");
    const step = matchingStep(open(t.secret, user.id), code.replace(/\s/g, ""), 0);
    if (step === null) throw invalid({ code: "twoStep.error.code" });
    await tx.query("update user_two_step set confirmed_at=now(), last_step=$2 where user_id=$1", [user.id, step]);
    // Devices that signed in with the password alone sign in again.
    await tx.query("update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null and id is distinct from $2", [user.id, user.session_id ?? null]);
    await audit(tx, null, "account.two_step_on", "user", user.id, {}, user.id);
    return replaceRecoveryCodes(tx, user.id);
  });
  await sendMail(user.email, "mail.twoStepOn.subject", "mail.twoStepOn.body", appUrl("/account"));
  return codes;
}

export async function newRecoveryCodes(user: Person, code: string): Promise<string[]> {
  await limitCodes(user.id);
  return systemTx(async (tx) => {
    if (!(await useCode(tx, user.id, code))) throw invalid({ code: "twoStep.error.code" });
    await audit(tx, null, "account.recovery_codes_replaced", "user", user.id, {}, user.id);
    return replaceRecoveryCodes(tx, user.id);
  });
}

export async function turnOffTwoStep(user: Person, input: { password: string; code: string }) {
  await checkPassword(user.id, input.password);
  await limitCodes(user.id);
  await systemTx(async (tx) => {
    if (!(await useCode(tx, user.id, input.code))) throw invalid({ code: "twoStep.error.code" });
    await removeTwoStep(tx, user.id, user.id);
  });
  await sendMail(user.email, "mail.twoStepOff.subject", "mail.twoStepOff.body", appUrl("/account"));
}

/** Also used by scripts/reset-two-step.ts, for someone who lost both the phone and the recovery codes. */
export async function removeTwoStep(tx: Queryable, userId: string, actor: string | null): Promise<boolean> {
  const r = await one(tx, "delete from user_two_step where user_id=$1 returning user_id", [userId]);
  if (r) await audit(tx, null, "account.two_step_off", "user", userId, {}, actor);
  return !!r;
}

// ───────────── Signing in ─────────────

/** After the right password: a token for the second step, good for ten minutes and five tries. */
export async function startSecondStep(userId: string): Promise<string> {
  const token = newToken();
  await systemQuery("insert into auth_tokens (user_id, kind, token_hash, expires_at) values ($1,'two_step',$2, now() + interval '10 minutes')", [userId, hashToken(token)]);
  return token;
}

/** Returns whose code it was. The caller starts the session. */
export async function finishSecondStep(token: string | undefined, code: string): Promise<string> {
  const expired = () => new AppError("unauthenticated", "twoStep.error.expired");
  const find = "from auth_tokens where token_hash=$1 and kind='two_step' and used_at is null and expires_at > now()";
  const [who] = token ? await systemQuery<{ user_id: string }>(`select user_id ${find}`, [hashToken(token)]) : [];
  if (!token || !who) throw expired();
  await limitCodes(who.user_id);
  // The outcome is returned, not thrown: a wrong try must stay counted.
  const result = await systemTx(async (tx) => {
    const t = await one<{ id: string }>(tx, `select id ${find} for update`, [hashToken(token)]);
    if (!t) return "expired";
    const how = await useCode(tx, who.user_id, code);
    if (!how) {
      const left = await one<{ used_at: Date | null }>(tx, "update auth_tokens set attempts=attempts+1, used_at=case when attempts+1 >= $2 then now() end where id=$1 returning used_at", [t.id, TRIES]);
      return left?.used_at ? "expired" : "wrong";
    }
    await tx.query("update auth_tokens set used_at=now() where id=$1", [t.id]);
    if (how === "recovery") await audit(tx, null, "account.recovery_code_used", "user", who.user_id, {}, who.user_id);
    return how;
  });
  if (result === "expired") throw expired();
  if (result === "wrong") throw invalid({ code: "twoStep.error.code" });
  if (result === "recovery") {
    const [u] = await systemQuery<{ email: string }>("select email from users where id=$1", [who.user_id]);
    await sendMail(u.email, "mail.recoveryCodeUsed.subject", "mail.recoveryCodeUsed.body", appUrl("/account"));
  }
  return who.user_id;
}

// ───────────── An institution's rule ─────────────

/** True when this person belongs to the workspace but must turn on two-step sign-in before it opens. */
export async function twoStepBlocks(userId: string, slug: string): Promise<boolean> {
  if (isDemoSite()) return false;
  const [r] = await systemQuery(
    `select 1 from institutions i join memberships m on m.institution_id=i.id and m.user_id=$1 and m.status='active'
      where i.slug=$2 and i.status='active' and i.two_step_required
        and exists (select 1 from role_grants g where g.membership_id=m.id and g.revoked_at is null and g.role = any($3))
        and not exists (select 1 from user_two_step t where t.user_id=$1 and t.confirmed_at is not null)`,
    [userId, slug.toLowerCase(), PROTECTED_ROLES],
  );
  return !!r;
}

/** How many of the people the rule covers have it on. Counts only, for the owner's settings. */
export async function twoStepCoverage(ctx: WorkspaceCtx): Promise<{ on: number; all: number }> {
  assertCan(ctx, "institution.manage");
  const [r] = await systemQuery<{ on: number; all: number }>(
    `select count(*)::int as all, count(t.user_id)::int as on from memberships m left join user_two_step t on t.user_id=m.user_id and t.confirmed_at is not null
      where m.institution_id=$1 and m.status='active'
        and exists (select 1 from role_grants g where g.membership_id=m.id and g.revoked_at is null and g.role = any($2))`,
    [ctx.institution.id, PROTECTED_ROLES],
  );
  return r;
}

export async function setTwoStepRule(ctx: WorkspaceCtx, required: boolean) {
  assertCan(ctx, "institution.manage");
  if (required) {
    const closed = twoStepClosed();
    if (closed) throw forbidden(`twoStep.error.${closed}`);
    // Otherwise the owner would be the first one locked out.
    if (!(await hasTwoStep(ctx.user.id))) throw conflict("twoStep.error.ownFirst");
  }
  await ctxTx(ctx, async (tx) => {
    await tx.query("update institutions set two_step_required=$2 where id=$1", [ctx.institution.id, required]);
    await audit(tx, ctx.institution.id, required ? "institution.two_step_required" : "institution.two_step_optional", "institution", ctx.institution.id, {}, ctx.user.id);
  });
}
