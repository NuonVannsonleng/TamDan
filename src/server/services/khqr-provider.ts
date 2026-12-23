// Who answers "has this code been paid?".
//
// REAL PAYMENTS ARE OFF. Without TAMDAN_PAYMENTS_LIVE=1 and Bakong credentials every code is a test
// code: it points to an account that doesn't exist, so no bank app can pay it. Turning live payments
// on needs the product owner's approval and a Bakong Open API token.
//
// Bakong Open API (National Bank of Cambodia, document 1.0.2): POST /v1/check_transaction_by_md5 with
// a bearer token. responseCode 0 = found; 1 with errorCode 1 = not found (yet), 3 = failed.
import { isKhqrCurrency, type KhqrCurrency } from "@/lib/khqr";
import { parseMoney } from "@/lib/money";

const TIMEOUT_MS = 10_000;
/** Test codes send money nowhere. */
/** Starts the reference of every simulated payment, so its receipt can say that no money moved. */
export const TEST_REFERENCE = "TEST-";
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

const live = () => process.env.TAMDAN_PAYMENTS_LIVE === "1" && !!process.env.BAKONG_API_URL?.startsWith("https://") && !!process.env.BAKONG_API_TOKEN;

/**
 * Which kind of code an institution gets, or null for none. Demo institutions never get real codes.
 * On a production server a real institution never gets test codes: "Pretend to pay" would mark
 * invoices as paid without any money.
 */
export function providerFor(isDemo: boolean): PaymentChecker["name"] | null {
  if (!isDemo && live()) return "bakong";
  if (isDemo) return "simulated";
  return process.env.NODE_ENV !== "production" && process.env.TAMDAN_DEV_TOOLS === "1" ? "simulated" : null;
}

export function checkerFor(name: PaymentChecker["name"]): PaymentChecker | null {
  if (name === "simulated") return simulatedChecker;
  return live() ? bakongChecker(process.env.BAKONG_API_URL!, process.env.BAKONG_API_TOKEN!) : null;
}
