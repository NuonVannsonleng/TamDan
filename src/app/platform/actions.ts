"use server";
import { revalidatePath } from "next/cache";
import { run, formObject } from "@/server/action";
import { getCurrentUser } from "@/server/auth/session";
import { setInstitutionStatus } from "@/server/services/platform";
import {
  declineCustomRequest,
  endComplimentary,
  extendTrial,
  grantComplimentary,
  recordEntry,
  refreshInstitution,
  renewOnCurrentTerms,
  reverseEntry,
  savePlan,
  savePlatformSettings,
  voidInvoice,
} from "@/server/services/platform-billing";
import { getLocale } from "@/server/i18n";
import { tryBakong, tryEmail } from "@/server/services/live-check";
import { answerFeedback, closeFeedback } from "@/server/services/feedback";
import { declineVerification, removeVerification, verifyInstitution } from "@/server/services/verification";

// The services check that the caller is a platform operator.
export async function setStatusAction(fd: FormData) {
  return run(async () => {
    const status = fd.get("status") === "suspended" ? "suspended" : "active";
    return setInstitutionStatus(await getCurrentUser(), String(fd.get("id")), status);
  });
}

/** Asks Bakong about a code that doesn't exist, to see whether the connection works. */
export async function tryBakongAction() {
  return run(async () => tryBakong(await getCurrentUser()));
}

/** One real email to the operator who pressed the button. */
export async function tryEmailAction() {
  return run(async () => tryEmail(await getCurrentUser(), await getLocale()));
}

export async function savePlanAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const plan = await savePlan(await getCurrentUser(), { ...o, id: o.id || null, institutionId: o.institutionId || null, allModules: o.allModules === "on", modules: fd.getAll("modules").map(String) });
    revalidatePath("/platform", "layout"); // the tab counts the requests still waiting
    return plan;
  });
}

export async function saveSettingsAction(fd: FormData) {
  return run(async () => savePlatformSettings(await getCurrentUser(), formObject(fd)));
}

export async function recordPaymentAction(fd: FormData) {
  return run(async () => recordEntry(await getCurrentUser(), { ...formObject(fd), kind: "payment" }));
}

export async function recordCreditAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return recordEntry(await getCurrentUser(), { invoiceId: o.invoiceId, amount: o.amount, reason: o.reason, requestKey: o.requestKey, kind: "credit" });
  });
}

export async function reverseEntryAction(fd: FormData) {
  return run(async () => reverseEntry(await getCurrentUser(), formObject(fd)));
}

export async function voidInvoiceAction(fd: FormData) {
  return run(async () => voidInvoice(await getCurrentUser(), formObject(fd)));
}

export async function extendTrialAction(fd: FormData) {
  return run(async () => extendTrial(await getCurrentUser(), formObject(fd)));
}

export async function grantComplimentaryAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return grantComplimentary(await getCurrentUser(), { ...o, planId: o.planId || null, endsOn: o.endsOn || null });
  });
}

export async function endComplimentaryAction(fd: FormData) {
  return run(async () => endComplimentary(await getCurrentUser(), formObject(fd)));
}

export async function renewOnCurrentTermsAction(fd: FormData) {
  return run(async () => renewOnCurrentTerms(await getCurrentUser(), String(fd.get("id"))));
}

export async function refreshInstitutionAction(fd: FormData) {
  return run(async () => refreshInstitution(await getCurrentUser(), String(fd.get("id"))));
}

export async function declineCustomRequestAction(fd: FormData) {
  return run(async () => declineCustomRequest(await getCurrentUser(), formObject(fd)));
}

export async function verifyInstitutionAction(fd: FormData) {
  return run(async () => verifyInstitution(await getCurrentUser(), { id: fd.get("id"), documentChecked: fd.get("documentChecked") === "on", contactChecked: fd.get("contactChecked") === "on" }));
}

export async function declineVerificationAction(fd: FormData) {
  return run(async () => declineVerification(await getCurrentUser(), { id: fd.get("id"), reason: fd.get("reason") }));
}

export async function removeVerificationAction(fd: FormData) {
  return run(async () => removeVerification(await getCurrentUser(), { id: fd.get("id"), reason: fd.get("reason") }));
}

export async function answerFeedbackAction(fd: FormData) {
  return run(async () => answerFeedback(await getCurrentUser(), { id: fd.get("id"), reply: fd.get("reply") }));
}

export async function closeFeedbackAction(fd: FormData) {
  return run(async () => closeFeedback(await getCurrentUser(), fd.get("id")));
}
