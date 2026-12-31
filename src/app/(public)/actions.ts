"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { run, formObject } from "@/server/action";
import {
  signUp,
  signIn,
  completeSignIn,
  revokeSessionToken,
  requestPasswordReset,
  resetPassword,
  resendVerification,
  setUserLocale,
  createSession,
  revokeSession,
  revokeOtherSessions,
} from "@/server/services/accounts";
import { deleteAccount } from "@/server/services/account-data";
import { confirmTwoStep, newRecoveryCodes, startTwoStep, turnOffTwoStep } from "@/server/services/two-step";
import { qrPath } from "@/lib/qr";
import { getCurrentUser, setSessionCookie, clearSessionCookie, getSessionToken, requestMeta, setPendingCookie, getPendingToken, clearPendingCookie } from "@/server/auth/session";
import { LOCALE_COOKIE, getLocale } from "@/server/i18n";
import { isLocale } from "@/lib/i18n";
import { AppError } from "@/server/errors";
import { isDemoSite } from "@/server/demo-site";
import { acceptInvitation } from "@/server/services/invitations";
import { createInstitution, slugAvailable } from "@/server/services/institutions";
import { hashToken } from "@/server/auth/password";

function safeNext(n: string | undefined) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/home";
}

export async function signUpAction(fd: FormData) {
  return run(async () => {
    if (isDemoSite()) throw new AppError("forbidden", "demoSite.closedBody");
    const o = formObject(fd);
    const meta = await requestMeta();
    const r = await signUp({ ...o, locale: await getLocale() }, meta.ip);
    if (r.userId) await setSessionCookie(await createSession(r.userId, meta.userAgent));
    return { next: safeNext(o.next), created: !!r.userId };
  });
}

export async function signInAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const r = await signIn({ email: o.email, password: o.password }, await requestMeta());
    if (!r.token) {
      await setPendingCookie(r.pending!);
      return { next: `/signin/code?next=${encodeURIComponent(safeNext(o.next))}` };
    }
    await setSessionCookie(r.token);
    return { next: safeNext(o.next) };
  });
}

export async function signInCodeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const r = await completeSignIn(await getPendingToken(), o.code ?? "", (await requestMeta()).userAgent);
    await setSessionCookie(r.token);
    await clearPendingCookie();
    return { next: safeNext(o.next) };
  });
}

async function signedIn() {
  const u = await getCurrentUser();
  if (!u) throw new AppError("unauthenticated", "error.signInAgain");
  return u;
}

export async function startTwoStepAction(fd: FormData) {
  return run(async () => {
    const r = await startTwoStep(await signedIn(), String(fd.get("password") ?? ""));
    return { ...r, qr: qrPath(r.uri) };
  });
}

export async function confirmTwoStepAction(fd: FormData) {
  return run(async () => confirmTwoStep(await signedIn(), String(fd.get("code") ?? "")));
}

export async function newRecoveryCodesAction(fd: FormData) {
  return run(async () => newRecoveryCodes(await signedIn(), String(fd.get("code") ?? "")));
}

export async function turnOffTwoStepAction(fd: FormData) {
  return run(async () => turnOffTwoStep(await signedIn(), { password: String(fd.get("password") ?? ""), code: String(fd.get("code") ?? "") }));
}

export async function deleteAccountAction(fd: FormData) {
  return run(async () => {
    const u = await signedIn();
    if (fd.get("understood") !== "on") throw new AppError("validation", "error.validation", { understood: "v.required" });
    await deleteAccount(u.id, { password: String(fd.get("password") ?? ""), code: String(fd.get("code") ?? "") });
    await clearSessionCookie();
  });
}

export async function signOutAction() {
  const token = await getSessionToken();
  if (token) await revokeSessionToken(token);
  await clearSessionCookie();
  redirect("/");
}

export async function forgotAction(fd: FormData) {
  return run(async () => {
    if (isDemoSite()) throw new AppError("forbidden", "demoSite.noReset");
    await requestPasswordReset(String(fd.get("email") ?? ""), (await requestMeta()).ip);
  });
}

export async function resetAction(fd: FormData) {
  return run(async () => {
    await resetPassword(String(fd.get("token") ?? ""), String(fd.get("password") ?? ""));
  });
}

export async function resendVerificationAction() {
  return run(async () => {
    const u = await getCurrentUser();
    if (!u) throw new AppError("unauthenticated", "error.signInAgain");
    await resendVerification(u.id);
  });
}

export async function setLocaleAction(locale: string) {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 365 * 86400 });
  const u = await getCurrentUser();
  if (u) await setUserLocale(u.id, locale);
}

export async function acceptInviteAction(fd: FormData) {
  return run(async () => {
    const u = await getCurrentUser();
    if (!u) throw new AppError("unauthenticated", "error.signInAgain");
    return acceptInvitation(u, String(fd.get("token") ?? ""));
  });
}

export async function createInstitutionAction(fd: FormData) {
  return run(async () => {
    const u = await getCurrentUser();
    if (!u) throw new AppError("unauthenticated", "error.signInAgain");
    return createInstitution(u, formObject(fd));
  });
}

export async function checkSlugAction(slug: string) {
  return slugAvailable(slug);
}

export async function revokeSessionAction(fd: FormData) {
  return run(async () => {
    const u = await getCurrentUser();
    if (!u) throw new AppError("unauthenticated", "error.signInAgain");
    await revokeSession(u.id, String(fd.get("sessionId") ?? ""));
  });
}

export async function revokeOtherSessionsAction() {
  return run(async () => {
    const u = await getCurrentUser();
    const token = await getSessionToken();
    if (!u || !token) throw new AppError("unauthenticated", "error.signInAgain");
    await revokeOtherSessions(u.id, hashToken(token));
  });
}
