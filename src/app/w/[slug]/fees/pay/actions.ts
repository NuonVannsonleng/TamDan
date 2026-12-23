"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { checkOnlinePayment, pretendToPay, startOnlinePayment } from "@/server/services/online-payments";

export async function startPaymentAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const amount = o.choice === "other" ? o.amount : (o[`amount.${o.choice}`] ?? "");
    return startOnlinePayment(await actionWorkspace(o.slug), { personId: o.personId, invoiceId: o.invoiceId, amount, requestKey: o.requestKey });
  });
}

/** Asks the bank through the server. The page can't say that something was paid. */
export async function checkPaymentAction(slug: string, id: string) {
  return run(async () => (await checkOnlinePayment(await actionWorkspace(slug), id)).state);
}

export async function pretendToPayAction(fd: FormData) {
  return run(async () => pretendToPay(await actionWorkspace(String(fd.get("slug"))), String(fd.get("id"))));
}
