"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { choosePlan, setRenewal, withdrawInvoice } from "@/server/services/subscriptions";

export async function choosePlanAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return choosePlan(await actionWorkspace(o.slug), {
      planId: o.planId,
      interval: o.interval,
      requestKey: o.requestKey,
      expected: { kind: o.expectedKind, amountMinor: o.expectedAmount, startsOn: o.expectedStart },
    });
  });
}

export async function setRenewalAction(fd: FormData) {
  return run(async () => setRenewal(await actionWorkspace(String(fd.get("slug"))), fd.get("renews") === "true"));
}

export async function withdrawInvoiceAction(fd: FormData) {
  return run(async () => withdrawInvoice(await actionWorkspace(String(fd.get("slug"))), String(fd.get("id"))));
}
