"use server";
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { saveFinanceSettings } from "@/server/services/fees";

export async function saveFinanceSettingsAction(fd: FormData) {
  return run(async () =>
    saveFinanceSettings(await actionWorkspace(String(fd.get("slug") ?? "")), { paymentInstructions: String(fd.get("paymentInstructions") ?? ""), receiptNote: String(fd.get("receiptNote") ?? "") }),
  );
}
