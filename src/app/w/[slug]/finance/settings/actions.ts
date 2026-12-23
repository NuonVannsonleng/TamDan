"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { saveFinanceSettings } from "@/server/services/fees";
import { saveKhqrSettings } from "@/server/services/online-payments";

export async function saveFinanceSettingsAction(fd: FormData) {
  return run(async () =>
    saveFinanceSettings(await actionWorkspace(String(fd.get("slug") ?? "")), { paymentInstructions: String(fd.get("paymentInstructions") ?? ""), receiptNote: String(fd.get("receiptNote") ?? "") }),
  );
}

export async function saveKhqrSettingsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const text = (k: string) => o[k] ?? "";
    return saveKhqrSettings(await actionWorkspace(o.slug), {
      enabled: o.enabled === "on",
      account: text("account"),
      name: text("name"),
      city: text("city"),
      merchantId: text("merchantId"),
      bank: text("bank"),
    });
  });
}
