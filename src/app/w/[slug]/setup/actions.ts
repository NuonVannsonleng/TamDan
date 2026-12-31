"use server";
// Setup wizard steps 2–6. Each step saves its data and records progress (markSetupStep), so a
// returning owner resumes where they left off; nothing here creates a second institution.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { invalid } from "@/server/errors";
import { completeSetup, markSetupStep, updateInstitutionSettings } from "@/server/services/institutions";
import { createPeriod } from "@/server/services/academics";
import { LABEL_KEYS, LIST_KEYS, MODULES, type SetupStep } from "@/lib/templates";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

function workingDaysOf(fd: FormData): number[] {
  const days = [...new Set(fd.getAll("workingDays").map(Number))].filter((d) => d >= 1 && d <= 7).sort();
  if (!days.length) throw invalid({ workingDays: "v.workingDays" });
  return days;
}

/** Step 2: labels (display only), modules and working days. */
export async function saveStructureAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    const o = formObject(fd);
    await updateInstitutionSettings(ctx, {
      labels: Object.fromEntries([...LABEL_KEYS, ...LIST_KEYS].map((k) => [k, (o[`label.${k}`] ?? "").trim()])),
      modules: Object.fromEntries(MODULES.map((m) => [m, o[`module.${m}`] === "on"])),
      workingDays: workingDaysOf(fd),
    });
    await markSetupStep(ctx, "structure");
  });
}

/** Step 3: first academic year or intake (optionally split into terms) and working days. */
export async function savePeriodAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    const o = formObject(fd);
    // Validate working days before creating anything, so a retry never duplicates the period.
    const workingDays = fd.has("workingDays.present") ? workingDaysOf(fd) : null;
    const r = await createPeriod(ctx, { ...o, parentId: null, termCount: o.split === "on" ? o.termCount : 0 });
    if (workingDays) await updateInstitutionSettings(ctx, { workingDays });
    await markSetupStep(ctx, "calendar");
    return r;
  });
}

const STEPS: SetupStep[] = ["structure", "calendar", "classes", "people"];

/** Record a step as reviewed (e.g. "Continue" on step 5) and move on. */
export async function markStepAction(fd: FormData) {
  return run(async () => {
    const step = String(fd.get("step") ?? "") as SetupStep;
    if (!STEPS.includes(step)) throw invalid({ step: "v.invalid" });
    await markSetupStep(await actionWorkspace(slugOf(fd)), step);
  });
}

export async function finishSetupAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    await markSetupStep(ctx, "checklist");
    await completeSetup(ctx);
  });
}
