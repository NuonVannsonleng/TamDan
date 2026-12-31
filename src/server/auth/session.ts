import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { userForSessionToken, SESSION_DAYS } from "../services/accounts";

export const SESSION_COOKIE = "td_session";

export const getCurrentUser = cache(async () => {
  const c = await cookies();
  return userForSessionToken(c.get(SESSION_COOKIE)?.value);
});

export async function requireUser(next?: string) {
  const u = await getCurrentUser();
  if (!u) redirect(`/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  return u;
}

export async function setSessionCookie(token: string) {
  const c = await cookies();
  c.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

// Between the password and the code. It opens nothing but the second step.
const PENDING_COOKIE = "td_second_step";
export async function setPendingCookie(token: string) {
  (await cookies()).set(PENDING_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/signin", maxAge: 600 });
}
export async function getPendingToken() {
  return (await cookies()).get(PENDING_COOKIE)?.value;
}
export async function clearPendingCookie() {
  (await cookies()).delete({ name: PENDING_COOKIE, path: "/signin" });
}

export async function getSessionToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function requestMeta() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local",
    userAgent: h.get("user-agent") ?? "",
  };
}
