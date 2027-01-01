"use server";
// Fee plan and batch billing actions. The service checks module, permission and campus again and
// recomputes every amount at confirmation.
import { run } from "@/server/action";
import { getT } from "@/server/i18n";
import { noticesSoon } from "@/server/deliver";
import { actionWorkspace } from "@/server/workspace";
import { copyPlan, createPlan, deleteDraftPlan, findBillable, issueBatch, previewBatch, setPlanStatus, updatePlan } from "@/server/services/fees";
import { itemRows, shareRows } from "../invoices/form-data";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

function planInput(fd: FormData) {
  const details = { name: str(fd, "name"), description: str(fd, "description"), periodId: str(fd, "periodId"), programId: str(fd, "programId") };
  // A billed plan's form has no items or schedule: only its details can change.
  return fd.has("detailsOnly") ? details : { ...details, currency: str(fd, "currency"), items: itemRows(fd), installments: shareRows(fd) };
}

export async function savePlanAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(str(fd, "slug"));
    const planId = str(fd, "planId");
    if (!planId) return createPlan(ctx, planInput(fd));
    await updatePlan(ctx, planId, planInput(fd), Number(str(fd, "version")));
    return { id: planId };
  });
}

export async function setPlanStatusAction(fd: FormData) {
  return run(async () => setPlanStatus(await actionWorkspace(str(fd, "slug")), str(fd, "planId"), str(fd, "to"), Number(str(fd, "version"))));
}

export async function copyPlanAction(fd: FormData) {
  return run(async () => {
    const t = await getT();
    return copyPlan(await actionWorkspace(str(fd, "slug")), str(fd, "planId"), t("fees.plan.copyName", { name: str(fd, "name") }));
  });
}

export async function deletePlanAction(fd: FormData) {
  return run(async () => deleteDraftPlan(await actionWorkspace(str(fd, "slug")), str(fd, "planId")));
}

export async function findBillableAction(slug: string, filter: { sectionId?: string; programId?: string; q?: string }) {
  return run(async () => findBillable(await actionWorkspace(slug), filter));
}

export async function previewBatchAction(slug: string, planId: string, personIds: string[]) {
  return run(async () => previewBatch(await actionWorkspace(slug), { planId, personIds }));
}

export async function issueBatchAction(slug: string, input: { planId: string; personIds: string[]; previewHash: string; requestKey: string }) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    const r = await issueBatch(ctx, input);
    noticesSoon(ctx);
    return r;
  });
}
