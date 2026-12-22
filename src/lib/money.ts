// Exact money arithmetic (phase 3). Every amount is an integer number of minor units (cents)
// next to an ISO currency code. Nothing here uses fractional numbers for money, and nothing
// assumes a tax rule, fee or pay formula. Shared by server and client.

const DIGITS = new Map<string, number>();

/** Decimal places of a currency (ISO 4217): USD 2, JPY 0, KWD 3. Unknown codes are refused. */
export function currencyDigits(currency: string): number {
  let d = DIGITS.get(currency);
  if (d === undefined) {
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("invalid currency code");
    d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    DIGITS.set(currency, d);
  }
  return d;
}

export function isCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code);
}

function assertMinor(n: number) {
  if (!Number.isSafeInteger(n)) throw new Error("money must be a whole number of minor units");
}

const KHMER_ZERO = 0x17e0;

/**
 * Parse what a person typed ("1,250.50", "៥០", " 300 ") into minor units.
 * Returns null when it isn't a plain non-negative amount or has more decimals than the currency.
 */
export function parseMoney(input: string, currency: string): number | null {
  const s = input
    .trim()
    .replace(/[\u17e0-\u17e9]/g, (c) => String(c.charCodeAt(0) - KHMER_ZERO));
  // Commas only as thousands separators in the right places: "1,5" is ambiguous, so refuse it.
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ""] = s.replace(/,/g, "").split(".");
  const digits = currencyDigits(currency);
  if (frac.length > digits) return null;
  const n = Number(whole + frac.padEnd(digits, "0"));
  return Number.isSafeInteger(n) ? n : null;
}

/** Plain decimal text for form fields and CSV: 125050 USD → "1250.50". */
export function minorToDecimal(minor: number, currency: string): string {
  assertMinor(minor);
  const digits = currencyDigits(currency);
  const sign = minor < 0 ? "-" : "";
  const s = String(Math.abs(minor)).padStart(digits + 1, "0");
  return digits === 0 ? sign + s : `${sign}${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

/** Display text with the currency code, for example "USD 1,250.50". Always names the currency. */
export function formatMoney(minor: number, currency: string): string {
  const dec = minorToDecimal(minor, currency);
  const neg = dec.startsWith("-");
  const [whole, frac] = (neg ? dec.slice(1) : dec).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  // Riel has no coins in circulation: leave out empty decimals, but never hide a real fraction.
  const tail = frac === undefined || (currency === "KHR" && /^0+$/.test(frac)) ? "" : `.${frac}`;
  return `${neg ? "−" : ""}${currency} ${grouped}${tail}`;
}

export function sumMinor(values: Iterable<number>): number {
  let t = 0;
  for (const v of values) {
    assertMinor(v);
    t += v;
  }
  assertMinor(t);
  return t;
}

/** n × num / den, rounded half away from zero, computed with integers. */
export function mulDiv(n: number, num: number, den: number): number {
  assertMinor(n);
  assertMinor(num);
  assertMinor(den);
  if (den <= 0) throw new Error("denominator must be positive");
  const p = BigInt(n) * BigInt(num);
  const d = BigInt(den);
  const abs = p < 0n ? -p : p;
  const q = (abs * 2n + d) / (d * 2n);
  const r = Number(p < 0n ? -q : q);
  assertMinor(r);
  return r;
}

/** Percentage in basis points: 10000 = 100%. */
export const percentOf = (minor: number, bp: number) => mulDiv(minor, bp, 10_000);

/** "12.5" → 1250 basis points; null when not a percentage with at most two decimals. */
export function parsePercentBp(input: string, maxBp = 10_000): number | null {
  const s = input.trim().replace(/%$/, "").trim();
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  const bp = Number(w) * 100 + Number(f.padEnd(2, "0"));
  return bp <= maxBp ? bp : null;
}

export function formatPercentBp(bp: number): string {
  const s = (bp / 100).toFixed(2).replace(/\.?0+$/, "");
  return `${s}%`;
}

/**
 * Split a total by shares (basis points adding up to 10000) so the parts add up exactly.
 * Each part is rounded down; the leftover units go to the earliest parts, one each.
 */
export function splitByShares(total: number, sharesBp: number[]): number[] {
  assertMinor(total);
  if (total < 0) throw new Error("total must not be negative");
  if (!sharesBp.length || sharesBp.some((s) => !Number.isInteger(s) || s <= 0) || sharesBp.reduce((a, b) => a + b, 0) !== 10_000)
    throw new Error("shares must be positive and add up to 100%");
  const parts = sharesBp.map((s) => Number((BigInt(total) * BigInt(s)) / 10_000n));
  let rest = total - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i]++;
  return parts;
}

// ───────────── Invoices ─────────────

export interface ChargeItem {
  description: string;
  amountMinor: number;
  scholarshipApplies: boolean;
}
export interface AwardInput {
  awardId: string;
  name: string;
  kind: "percent" | "fixed";
  percentBp: number | null;
  amountMinor: number | null;
  currency: string | null;
}
export interface InvoiceLineDraft {
  kind: "charge" | "scholarship";
  description: string;
  amountMinor: number;
  awardId: string | null;
}

/**
 * Invoice lines from charges and scholarship awards. Percentages apply to the original amount of
 * the charges that allow scholarships (not to each other), in the order given. Together, awards never
 * exceed those charges, so a total is never negative. Fixed awards in another currency are skipped.
 */
export function buildInvoiceLines(items: ChargeItem[], awards: AwardInput[], currency: string): { lines: InvoiceLineDraft[]; totalMinor: number; skippedAwardIds: string[] } {
  const lines: InvoiceLineDraft[] = items.map((i) => {
    assertMinor(i.amountMinor);
    if (i.amountMinor <= 0) throw new Error("a charge must be positive");
    return { kind: "charge", description: i.description, amountMinor: i.amountMinor, awardId: null };
  });
  const base = sumMinor(items.filter((i) => i.scholarshipApplies).map((i) => i.amountMinor));
  let left = base;
  const skippedAwardIds: string[] = [];
  for (const a of awards) {
    if (a.kind === "fixed" && a.currency !== currency) {
      skippedAwardIds.push(a.awardId);
      continue;
    }
    const want = a.kind === "percent" ? percentOf(base, a.percentBp ?? 0) : (a.amountMinor ?? 0);
    const amount = Math.min(want, left);
    if (amount <= 0) continue;
    left -= amount;
    lines.push({ kind: "scholarship", description: a.name, amountMinor: -amount, awardId: a.awardId });
  }
  return { lines, totalMinor: sumMinor(lines.map((l) => l.amountMinor)), skippedAwardIds };
}

export interface BalanceInput {
  totalMinor: number;
  chargesMinor: number; // later extra charges
  creditsMinor: number; // later credits
  paidMinor: number; // payments that have not been reversed
}
/** What is still owed. */
export const balanceOf = (b: BalanceInput) => sumMinor([b.totalMinor, b.chargesMinor, -b.creditsMinor, -b.paidMinor]);

/**
 * How much of the balance is past due on a date. Payments and credits settle the earliest
 * instalments first; extra charges are due at once. An instalment is overdue the day after it is due.
 */
export function overdueOf(b: BalanceInput, installments: { dueDate: string; amountMinor: number }[], today: string): number {
  const due = sumMinor(installments.filter((i) => i.dueDate < today).map((i) => i.amountMinor));
  return Math.min(Math.max(due + b.chargesMinor - b.creditsMinor - b.paidMinor, 0), Math.max(balanceOf(b), 0));
}

export type InvoiceState = "void" | "paid" | "partly_paid" | "unpaid";
export function invoiceState(status: "issued" | "void", b: BalanceInput): InvoiceState {
  if (status === "void") return "void";
  if (balanceOf(b) <= 0) return "paid";
  return b.paidMinor > 0 ? "partly_paid" : "unpaid";
}
