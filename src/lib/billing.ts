// TamDan subscription arithmetic (phase 5). Pure functions, shared by server, screens and tests.
import { addDays, daysBetween } from "./dates";
import { mulDiv } from "./money";

export const INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof INTERVALS)[number];

/**
 * Last day of a period that starts on `start` and lasts one month or year. When the end month is too
 * short (31 January + 1 month) the period runs to that month's last day, in the institution's favour.
 */
export function periodEnd(start: string, interval: BillingInterval): string {
  const [y, m, d] = start.split("-").map(Number);
  const months = y * 12 + (m - 1) + (interval === "month" ? 1 : 12);
  const ny = Math.floor(months / 12);
  const nm = (months % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const iso = (day: number) => `${ny}-${String(nm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return d > last ? iso(last) : addDays(iso(d), -1);
}

/** Price difference for the days left, counting today. Rounded to the nearest minor unit. */
export function upgradeCharge(oldPrice: number, newPrice: number, today: string, start: string, end: string): { amountMinor: number; days: number; of: number } {
  const of = daysBetween(start, end) + 1;
  const days = daysBetween(today, end) + 1;
  if (newPrice <= oldPrice || days < 1 || days > of) return { amountMinor: 0, days: 0, of };
  return { amountMinor: mulDiv(newPrice - oldPrice, days, of), days, of };
}
