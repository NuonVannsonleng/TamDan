// Real email through Resend (https://resend.com).
//
// REAL EMAIL IS OFF. Without TAMDAN_EMAIL_LIVE=1, RESEND_API_KEY and EMAIL_FROM everything stays in the
// local test inbox. Turning it on needs the product owner's approval. The public demo site and demo
// institutions never send real email, whatever the settings are.
import { createHash } from "node:crypto";
import { createT, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { isDemoSite } from "../demo-site";
import type { DeliveryProvider, SendResult } from "../services/messaging-core";

const TIMEOUT_MS = 10_000;

interface EmailSettings {
  key: string;
  from: string;
}

/** The service's settings, or null when something is missing or wrong. Never log or show the key. */
export function emailSettings(): EmailSettings | null {
  const { RESEND_API_KEY: key = "", EMAIL_FROM = "" } = process.env;
  const from = EMAIL_FROM.trim();
  const address = /^(?:[^<>"\r\n,;]{1,64} <([^<>]+)>|([^<>]+))$/.exec(from);
  return /^re_\w{8,}$/.test(key) && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address?.[1] ?? address?.[2] ?? "") ? { key, from } : null;
}
export const emailWanted = () => process.env.TAMDAN_EMAIL_LIVE === "1" && !isDemoSite();
/** True when people really get email from this site. */
export const emailIsLive = () => emailWanted() && !!emailSettings();

/** Null while email is off, or when a setting is wrong. */
export function liveEmailSender(): DeliveryProvider | null {
  const s = emailWanted() ? emailSettings() : null;
  return s && emailSender(s);
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The plain and the designed version of one email. Everything a person typed is escaped. */
export function renderEmail(m: { subject: string; body: string; link: string | null; locale: Locale }): { subject: string; text: string; html: string } {
  const t = createT(messagesFor(m.locale));
  const subject = m.subject.replace(/\s+/g, " ").trim();
  const link = m.link && /^https?:\/\//.test(m.link) ? m.link : null;
  // The last paragraph says who sent it and why: that goes below the button.
  const cut = m.body.lastIndexOf("\n\n");
  const [main, end] = cut > 0 ? [m.body.slice(0, cut), m.body.slice(cut + 2)] : [m.body, ""];
  const p = (s: string, style: string) => `<p style="margin:0 0 16px;white-space:pre-line;overflow-wrap:anywhere;${style}">${escape(s)}</p>`;
  const html = `<!doctype html><html lang="${m.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f3f7fa;color:#16324a;font:16px/1.6 'Noto Sans Khmer','Khmer OS',Inter,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;padding:28px 24px;background:#ffffff;border:1px solid #d7e3ec;border-radius:12px">
${p("TamDan", "font-weight:700;color:#0a6ea8")}
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.4">${escape(subject)}</h1>
${p(main, "")}${
    link
      ? `\n<p style="margin:24px 0"><a href="${escape(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0a6ea8;color:#ffffff;font-weight:600;text-decoration:none">${escape(t("mail.open"))}</a></p>
${p(`${t("mail.orCopy")}\n${link}`, "font-size:13px;color:#4d6477")}`
      : ""
  }${end && `\n${p(end, "margin-bottom:0;padding-top:16px;border-top:1px solid #d7e3ec;font-size:13px;color:#4d6477")}`}
</div></body></html>`;
  return { subject, text: link ? `${m.body}\n\n${link}` : m.body, html };
}

/**
 * Resend recognises a repeated Idempotency-Key for 24 hours and doesn't send again. The key also covers
 * the address and the words, so a corrected address counts as a new message.
 */
export function emailSender(s: EmailSettings, request: typeof fetch = fetch): DeliveryProvider {
  return {
    name: "resend",
    idempotent: true,
    simulated: false,
    async send(m): Promise<SendResult> {
      const body = JSON.stringify({ from: s.from, to: [m.to], ...renderEmail({ ...m, locale: m.locale ?? "en" }) });
      let res: Response;
      try {
        res = await request("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${s.key}`,
            "Content-Type": "application/json",
            "User-Agent": "TamDan/1.0",
            "Idempotency-Key": `${m.idempotencyKey}-${createHash("sha256").update(body).digest("hex").slice(0, 32)}`,
          },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: "error",
        });
      } catch {
        return { outcome: "unknown", reason: "no_response" };
      }
      let answer: { id?: unknown; name?: unknown } | null = null;
      try {
        answer = await res.json();
      } catch {
        // Handled by the status below.
      }
      if (res.ok) return { outcome: "accepted", ref: `re-${String(answer?.id ?? "").slice(0, 60)}` };
      // The name of the problem only: the rest of the answer can hold an address.
      const name = typeof answer?.name === "string" && /^[a-z_]{1,60}$/.test(answer.name) ? answer.name : "unknown";
      console.error(`[email] refused: ${res.status} ${name}`);
      if (res.status === 400 || res.status === 422) return { outcome: "permanent", reason: "address_rejected" };
      if (res.status >= 500) return { outcome: "unknown", reason: "no_response" };
      // Too fast, the day's limit, or a wrong key or domain that the operator has to mend.
      return { outcome: "temporary", reason: "provider_unavailable" };
    },
  };
}
