// Local authentication adapter (SIMULATED IDENTITY SERVICE).
// Spec default is a managed identity service such as Supabase Auth. No credentials were provided,
// so this adapter implements sign-up, email verification, sign-in, password recovery and
// session management against the local database. Verification and reset emails go to the local
// test inbox. Two-step sign-in is in two-step.ts. Before production, either swap this for a managed
// provider or have it reviewed (docs/DEPLOYMENT.md).
import { z } from "zod";
import { systemQuery, systemTx, one } from "../db";
import { AppError, invalid, zodFields } from "../errors";
import { hashPassword, verifyPassword, newToken, hashToken } from "../auth/password";
import { sendMail, appUrl } from "../auth/mail";
import { rateLimit } from "../auth/rate-limit";
import { audit } from "./audit";
import { finishSecondStep, hasTwoStep, startSecondStep } from "./two-step";

export const SESSION_DAYS = 30;

export const emailSchema = z.string().trim().toLowerCase().email("v.email").max(254);
export const passwordSchema = z.string().min(10, "v.passwordLength").max(200);
const signUpSchema = z.object({
  displayName: z.string().trim().min(1, "v.required").max(120),
  email: emailSchema,
  password: passwordSchema,
  locale: z.enum(["en", "km"]).default("en"),
});

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  locale: string;
  email_verified_at: Date | null;
  is_platform_operator: boolean;
  /** Two-step sign-in is on. */
  two_step: boolean;
}
const TWO_STEP = "exists (select 1 from user_two_step s2 where s2.user_id = u.id and s2.confirmed_at is not null) as two_step";

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

export async function signUp(input: unknown, ip = "local"): Promise<{ userId: string }> {
  const data = parse(signUpSchema, input);
  await rateLimit(`signup:${ip}`, 20, 3600);
  const existing = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [data.email]);
  if (existing.length) {
    // Do not reveal whether an address is registered: tell the owner by mail instead.
    await sendMail(data.email, "mail.existingAccount.subject", "mail.existingAccount.body", appUrl("/signin"));
    return { userId: "" };
  }
  const hash = await hashPassword(data.password);
  const [u] = await systemQuery<{ id: string }>(
    "insert into users (email, password_hash, display_name, locale) values ($1,$2,$3,$4) returning id",
    [data.email, hash, data.displayName, data.locale],
  );
  await issueVerification(u.id, data.email);
  return { userId: u.id };
}

export async function issueVerification(userId: string, email: string) {
  const token = newToken();
  await systemQuery(
    "insert into auth_tokens (user_id, kind, token_hash, expires_at) values ($1,'verify_email',$2, now() + interval '2 days')",
    [userId, hashToken(token)],
  );
  await sendMail(email, "mail.verify.subject", "mail.verify.body", appUrl(`/verify?token=${token}`));
}

export async function resendVerification(userId: string) {
  const u = await getUser(userId);
  if (!u || u.email_verified_at) return;
  await rateLimit(`verify:${userId}`, 5, 3600);
  await issueVerification(u.id, u.email);
}

export async function verifyEmail(token: string): Promise<boolean> {
  return systemTx(async (tx) => {
    const t = await one<{ id: string; user_id: string }>(
      tx,
      "select id, user_id from auth_tokens where token_hash=$1 and kind='verify_email' and used_at is null and expires_at > now() for update",
      [hashToken(token)],
    );
    if (!t) return false;
    await tx.query("update auth_tokens set used_at=now() where id=$1", [t.id]);
    await tx.query("update users set email_verified_at=coalesce(email_verified_at, now()) where id=$1", [t.user_id]);
    return true;
  });
}

/** With two-step sign-in on, the right password gives no session: only a token for completeSignIn. */
export async function signIn(
  input: { email: string; password: string },
  meta: { ip?: string; userAgent?: string } = {},
): Promise<{ userId: string; token?: string; pending?: string }> {
  const email = String(input.email ?? "").trim().toLowerCase();
  await rateLimit(`signin:${meta.ip ?? "local"}:${email}`, 10, 900);
  const [u] = await systemQuery<{ id: string; password_hash: string; locked_until: Date | null }>(
    "select id, password_hash, locked_until from users where lower(email)=$1",
    [email],
  );
  const ok = u ? await verifyPassword(String(input.password ?? ""), u.password_hash) : false;
  if (!u || !ok) {
    if (u) await systemQuery("update users set failed_logins = failed_logins + 1 where id=$1", [u.id]);
    throw new AppError("unauthenticated", "error.badCredentials");
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new AppError("rate_limited", "error.locked");
  await systemQuery("update users set failed_logins = 0 where id=$1", [u.id]);
  if (await hasTwoStep(u.id)) return { userId: u.id, pending: await startSecondStep(u.id) };
  return { userId: u.id, token: await createSession(u.id, meta.userAgent) };
}

export async function completeSignIn(pending: string | undefined, code: string, userAgent?: string): Promise<{ userId: string; token: string }> {
  const userId = await finishSecondStep(pending, code);
  return { userId, token: await createSession(userId, userAgent) };
}

export async function createSession(userId: string, userAgent?: string): Promise<string> {
  const token = newToken();
  await systemQuery(
    `insert into auth_sessions (id, user_id, expires_at, user_agent) values ($1,$2, now() + make_interval(days => $3), $4)`,
    [hashToken(token), userId, SESSION_DAYS, (userAgent ?? "").slice(0, 200)],
  );
  return token;
}

export async function userForSessionToken(token: string | undefined | null): Promise<(UserRow & { session_id: string }) | null> {
  if (!token) return null;
  const rows = await systemQuery<UserRow & { session_id: string; last_seen_at: Date }>(
    `select u.id, u.email, u.display_name, u.locale, u.email_verified_at, u.is_platform_operator, ${TWO_STEP}, s.id as session_id, s.last_seen_at
       from auth_sessions s join users u on u.id = s.user_id
      where s.id=$1 and s.revoked_at is null and s.expires_at > now()`,
    [hashToken(token)],
  );
  const r = rows[0];
  if (!r) return null;
  if (Date.now() - new Date(r.last_seen_at).getTime() > 5 * 60_000) {
    await systemQuery("update auth_sessions set last_seen_at=now() where id=$1", [r.session_id]);
  }
  return r;
}

export async function revokeSessionToken(token: string) {
  await systemQuery("update auth_sessions set revoked_at=now() where id=$1", [hashToken(token)]);
}

export async function listSessions(userId: string) {
  return systemQuery<{ id: string; created_at: Date; last_seen_at: Date; user_agent: string | null }>(
    "select id, created_at, last_seen_at, user_agent from auth_sessions where user_id=$1 and revoked_at is null and expires_at > now() order by last_seen_at desc",
    [userId],
  );
}

export async function revokeSession(userId: string, sessionId: string) {
  await systemQuery("update auth_sessions set revoked_at=now() where id=$1 and user_id=$2", [sessionId, userId]);
}

export async function revokeOtherSessions(userId: string, keepSessionId: string) {
  await systemQuery("update auth_sessions set revoked_at=now() where user_id=$1 and id<>$2 and revoked_at is null", [
    userId,
    keepSessionId,
  ]);
}

export async function requestPasswordReset(emailInput: string, ip = "local") {
  const email = parse(emailSchema, emailInput);
  await rateLimit(`reset:${ip}:${email}`, 5, 3600);
  const u = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [email]);
  // Same response whether or not the account exists.
  if (!u.length) return;
  const token = newToken();
  await systemQuery(
    "insert into auth_tokens (user_id, kind, token_hash, expires_at) values ($1,'reset_password',$2, now() + interval '1 hour')",
    [u[0].id, hashToken(token)],
  );
  await sendMail(email, "mail.reset.subject", "mail.reset.body", appUrl(`/reset?token=${token}`));
}

export async function resetPassword(token: string, newPassword: string) {
  const pw = parse(passwordSchema, newPassword);
  const hash = await hashPassword(pw);
  await systemTx(async (tx) => {
    const t = await one<{ id: string; user_id: string }>(
      tx,
      "select id, user_id from auth_tokens where token_hash=$1 and kind='reset_password' and used_at is null and expires_at > now() for update",
      [hashToken(token)],
    );
    if (!t) throw new AppError("validation", "error.tokenInvalid");
    await tx.query("update auth_tokens set used_at=now() where id=$1", [t.id]);
    // Resetting via emailed link also proves control of the address.
    await tx.query(
      "update users set password_hash=$2, failed_logins=0, email_verified_at=coalesce(email_verified_at, now()) where id=$1",
      [t.user_id, hash],
    );
    await tx.query("update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null", [t.user_id]);
    // A sign-in halfway through used the old password.
    await tx.query("update auth_tokens set used_at=now() where user_id=$1 and kind='two_step' and used_at is null", [t.user_id]);
  });
  await audit(null, null, "account.password_reset", "user", null, {});
}

export async function getUser(userId: string): Promise<UserRow | null> {
  const rows = await systemQuery<UserRow>(
    `select id, email, display_name, locale, email_verified_at, is_platform_operator, ${TWO_STEP} from users u where id=$1`,
    [userId],
  );
  return rows[0] ?? null;
}

export async function setUserLocale(userId: string, locale: "en" | "km") {
  await systemQuery("update users set locale=$2 where id=$1", [userId, locale]);
}
