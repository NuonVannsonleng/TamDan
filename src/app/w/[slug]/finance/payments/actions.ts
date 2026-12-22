"use server";
// Cashier actions. The services re-check module, permissions, campus scope, balances and the split.
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { previewPayment, recordPayment, reversePayment } from "@/server/services/payments";

export async function previewPaymentAction(slug: string, input: unknown) {
  return run(async () => previewPayment(await actionWorkspace(slug), input));
}

export async function recordPaymentAction(slug: string, input: unknown) {
  return run(async () => recordPayment(await actionWorkspace(slug), input));
}

export async function reversePaymentAction(fd: FormData) {
  return run(async () => reversePayment(await actionWorkspace(String(fd.get("slug") ?? "")), String(fd.get("paymentId") ?? ""), { reason: String(fd.get("reason") ?? "") }));
}
