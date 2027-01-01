"use server";
// Invoice actions. The service checks module, permission and campus again and recomputes every
// amount; nothing calculated in the browser is trusted.
import { run } from "@/server/action";
import { noticesSoon } from "@/server/deliver";
import { actionWorkspace } from "@/server/workspace";
import { adjustInvoice, issueSingle, previewSingle, voidInvoice } from "@/server/services/fees";
import { itemRows, shareRows } from "./form-data";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

const singleInput = (fd: FormData) => ({
  personId: str(fd, "personId"),
  description: str(fd, "description"),
  currency: str(fd, "currency"),
  items: itemRows(fd),
  installments: shareRows(fd),
  awardIds: fd.getAll("awardIds").filter((v): v is string => typeof v === "string"),
  note: str(fd, "note"),
});

export async function previewInvoiceAction(fd: FormData) {
  return run(async () => previewSingle(await actionWorkspace(str(fd, "slug")), singleInput(fd)));
}

export async function issueInvoiceAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(str(fd, "slug"));
    const r = await issueSingle(ctx, singleInput(fd), { previewHash: str(fd, "previewHash"), requestKey: str(fd, "requestKey") });
    noticesSoon(ctx);
    return r;
  });
}

export async function adjustInvoiceAction(fd: FormData) {
  return run(async () =>
    adjustInvoice(await actionWorkspace(str(fd, "slug")), str(fd, "invoiceId"), { kind: str(fd, "kind"), amount: str(fd, "amount"), reason: str(fd, "reason"), requestKey: str(fd, "requestKey") }),
  );
}

export async function voidInvoiceAction(fd: FormData) {
  return run(async () => voidInvoice(await actionWorkspace(str(fd, "slug")), str(fd, "invoiceId"), { reason: str(fd, "reason") }));
}
