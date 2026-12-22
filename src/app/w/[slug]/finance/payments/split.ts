// Pure helpers for the payment form: safe on server and client. All amounts are minor units.
import { sumMinor } from "@/lib/money";

/**
 * Apply an amount to invoices in the given order (oldest due first), filling each one before the
 * next. `firstId` moves one invoice to the front: the cashier arrived from it. Anything left over
 * is returned as `unassigned`; TamDan keeps no credit balances in this phase.
 */
export function defaultSplit(amountMinor: number, invoices: { id: string; balanceMinor: number }[], firstId?: string | null): { parts: Map<string, number>; unassigned: number } {
  const order = [...invoices.filter((i) => i.id === firstId), ...invoices.filter((i) => i.id !== firstId)];
  const parts = new Map<string, number>();
  let left = Math.max(amountMinor, 0);
  for (const i of order) {
    const part = Math.min(left, Math.max(i.balanceMinor, 0));
    if (part > 0) parts.set(i.id, part);
    left = sumMinor([left, -part]);
  }
  return { parts, unassigned: left };
}

/** One key per opened form, so a double tap or a retry returns the first result. */
export const newRequestKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
