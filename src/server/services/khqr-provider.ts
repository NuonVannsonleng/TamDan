// Who answers "has this code been paid?".
//
// REAL PAYMENTS ARE OFF. Without TAMDAN_PAYMENTS_LIVE=1, Bakong credentials and the institution on the
// owner's list (TAMDAN_PAYMENTS_SCHOOLS) no real code is made. A demo or a developer gets a test code: it points to an account that doesn't exist, so no bank app can pay it. Turning live payments
// on needs the product owner's approval and a Bakong Open API token.
//
// Bakong Open API (National Bank of Cambodia, document 1.0.2): POST /v1/check_transaction_by_md5 with
// a bearer token. responseCode 0 = found; 1 with errorCode 1 = not found (yet), 3 = failed.
import { randomBytes } from "node:crypto";
import { isKhqrCurrency, type KhqrCurrency } from "@/lib/khqr";
import { parseMoney } from "@/lib/money";

const TIMEOUT_MS = 10_000;
/** Starts the reference of every simulated payment, so its receipt can say that no money moved. */
export const TEST_REFERENCE = "TEST-";
/** Test codes send money nowhere. */
export const TEST_ACCOUNT = "tamdan_test@test";

export type CheckResult =
  | { state: "paid"; reference: string; to: string; from: string | null; currency: KhqrCurrency; amountMinor: number }
  | { state: "waiting" }
  /** No usable answer: try again later. `problem` is a code for the log, never the token or the answer. */
  | { state: "unknown"; problem: string };

export interface PaymentChecker {
  name: "bakong" | "simulated";
  check(p: { md5: string; id: string; currency: string; amount_minor: number; account: string; test_paid_at: Date | null }): Promise<CheckResult>;
}

/** Paid when someone pressed "Pretend to pay". Nothing leaves TamDan. */
export const simulatedChecker: PaymentChecker = {
  name: "simulated",
  async check(p) {
    if (!p.test_paid_at) return { state: "waiting" };
    return { state: "paid", reference: TEST_REFERENCE + p.id, to: p.account, from: "test_payer@test", currency: p.currency as KhqrCurrency, amountMinor: p.amount_minor };
  },
};

export function bakongChecker(url: string, token: string, request: typeof fetch = fetch): PaymentChecker {
  return {
    name: "bakong",
    async check(p) {
      let res: Response;
      try {
        res = await request(`${url.replace(/\/$/, "")}/v1/check_transaction_by_md5`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ md5: p.md5 }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: "error",
        });
      } catch {
        return { state: "unknown", problem: "unreachable" };
      }
      if (res.status === 401 || res.status === 403) return { state: "unknown", problem: "token" };
      if (res.status === 429) return { state: "unknown", problem: "too_many" };
      let body: { responseCode?: unknown; errorCode?: unknown; data?: Record<string, unknown> | null };
      try {
        body = await res.json();
      } catch {
        return { state: "unknown", problem: "answer" };
      }
      if (body.responseCode === 1 && (body.errorCode === 1 || body.errorCode === 3)) return { state: "waiting" };
      if (body.responseCode !== 0 || !body.data) return { state: "unknown", problem: body.errorCode === 6 ? "token" : "answer" };
      const { hash, toAccountId, fromAccountId, currency, amount } = body.data;
      // Anything unexpected is not a payment. A person can still see the transfer in the bank.
      if (typeof hash !== "string" || hash.length < 8 || typeof toAccountId !== "string" || typeof currency !== "string" || !isKhqrCurrency(currency)) return { state: "unknown", problem: "answer" };
      const amountMinor = typeof amount === "number" || typeof amount === "string" ? parseMoney(String(amount), currency) : null;
      if (amountMinor === null || amountMinor <= 0) return { state: "unknown", problem: "answer" };
      return { state: "paid", reference: hash, to: toAccountId, from: typeof fromAccountId === "string" ? fromAccountId.slice(0, 64) : null, currency, amountMinor };
    },
  };
}

/** The connection to Bakong, whether or not real payments are on. Never log or show the token. */
function connection(): { url: string; token: string } | null {
  const { BAKONG_API_URL: url = "", BAKONG_API_TOKEN: token = "" } = process.env;
  return url.startsWith("https://") && token ? { url, token } : null;
}

export interface PaymentRules {
  /** The owner's approval: TAMDAN_PAYMENTS_LIVE=1. */
  on: boolean;
  connected: boolean;
  /** Web names of the institutions that may take real payments, or "*" for all. Empty: none. */
  schools: string[] | "*";
  /** The most one code may ask for, per currency; a currency that isn't here can't be paid. Null: no limit. */
  max: Partial<Record<KhqrCurrency, number>> | null;
  /** The limit can't be read. Then nobody gets a real code. */
  broken: boolean;
}

/** TAMDAN_PAYMENTS_SCHOOLS="school-a,school-b" or "*"; TAMDAN_PAYMENTS_MAX="USD:1,KHR:4000" or nothing. */
export function paymentRules(): PaymentRules {
  const e = process.env;
  const list = (e.TAMDAN_PAYMENTS_SCHOOLS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const limits = (e.TAMDAN_PAYMENTS_MAX ?? "").trim();
  const max: NonNullable<PaymentRules["max"]> = {};
  let broken = false;
  for (const part of limits ? limits.split(",") : []) {
    const [currency, amount, more] = part.trim().split(":");
    const minor = isKhqrCurrency(currency) && amount && more === undefined ? parseMoney(amount, currency) : null;
    if (minor && minor > 0) max[currency as KhqrCurrency] = minor;
    else broken = true;
  }
  return { on: e.TAMDAN_PAYMENTS_LIVE === "1", connected: !!connection(), schools: list.includes("*") ? "*" : list, max: limits ? max : null, broken };
}

/** When the token ends, from the token itself. Null when it doesn't say. */
export function tokenEnds(): Date | null {
  try {
    const { exp } = JSON.parse(Buffer.from(connection()!.token.split(".")[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" && exp > 0 && exp < 1e11 ? new Date(exp * 1000) : null;
  } catch {
    return null;
  }
}

/**
 * Which kind of code an institution gets, or null for none. Demo institutions never get real codes, and
 * others only when they are on the owner's list. On a production server a real institution never gets
 * test codes: "Pretend to pay" would mark invoices as paid without any money.
 */
export function providerFor(i: { is_demo: boolean; slug: string }): PaymentChecker["name"] | null {
  if (i.is_demo) return "simulated";
  const r = paymentRules();
  if (r.on && r.connected && !r.broken && (r.schools === "*" || r.schools.includes(i.slug))) return "bakong";
  return process.env.NODE_ENV !== "production" && process.env.TAMDAN_DEV_TOOLS === "1" ? "simulated" : null;
}

/** Codes that were made already are still asked about when an institution is taken off the list. */
export function checkerFor(name: PaymentChecker["name"]): PaymentChecker | null {
  if (name === "simulated") return simulatedChecker;
  const c = connection();
  return c && paymentRules().on ? bakongChecker(c.url, c.token) : null;
}

/**
 * Asks Bakong about a code that doesn't exist. "Not found" proves that the address, the token and the
 * way from this server work. Moves no money and sends nothing about a person or a school.
 */
export async function askBakong(request?: typeof fetch): Promise<"ok" | "missing" | "unreachable" | "token" | "too_many" | "answer"> {
  const c = connection();
  if (!c) return "missing";
  const r = await bakongChecker(c.url, c.token, request).check({ md5: randomBytes(16).toString("hex"), id: "", currency: "USD", amount_minor: 0, account: "", test_paid_at: null });
  if (r.state === "waiting") return "ok";
  return r.state === "unknown" ? (r.problem as "unreachable" | "token" | "too_many" | "answer") : "answer";
}
