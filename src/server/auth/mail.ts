import { systemQuery } from "../db";

/**
 * SIMULATED MAIL. Phase 1 never sends external email: messages land in the local test inbox
 * (dev_outbox table, visible at /dev/inbox when TAMDAN_DEV_TOOLS=1). Replace this adapter with a
 * real provider only after delivery is authorized, and then the "email" item in services/live-check.ts.
 */
export async function sendMail(to: string, subject: string, body: string, link?: string) {
  await systemQuery("insert into dev_outbox (to_email, subject, body, link) values ($1,$2,$3,$4)", [
    to.toLowerCase(),
    subject,
    body,
    link ?? null,
  ]);
}

export function appUrl(path: string): string {
  const base = (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/$/, "");
  return base + path;
}

export function devToolsEnabled(): boolean {
  return process.env.TAMDAN_DEV_TOOLS === "1" && process.env.NODE_ENV !== "production";
}
