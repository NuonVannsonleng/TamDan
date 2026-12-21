"use server";
// Gradebook actions. Every call rebuilds the workspace context; the services re-check module,
// permission, section assignment, campus scope, workflow state and version.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import {
  amendResult,
  approveResults,
  archiveAssessment,
  createAssessment,
  getAssessment,
  publishResults,
  returnResults,
  saveResults,
  submitForReview,
  updateAssessment,
  type ResultInput,
} from "@/server/services/gradebook";
import { archiveScheme, assignSchemeToSection, createScheme, loadExampleScheme, setDefaultScheme, updateScheme, type SchemeInput } from "@/server/services/grading";

/** Checkbox fields arrive only when ticked; a hidden "<name>Present" marks that the box was shown. */
function assessmentInput(o: Record<string, string>) {
  return {
    sectionId: o.sectionId,
    title: o.title,
    kind: o.kind || "test",
    maxScore: o.maxScore,
    weight: o.weight === "" || o.weight === undefined ? "1" : o.weight,
    assessmentDate: o.assessmentDate,
    periodId: o.periodId,
    instructions: o.instructions,
    acceptsSubmissions: o.acceptsSubmissions === "on",
    dueAt: o.dueAt,
    allowLate: o.allowLate === "on",
  };
}

export async function createAssessmentAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return createAssessment(await actionWorkspace(o.slug), assessmentInput(o));
  });
}

export async function updateAssessmentAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const { sectionId: _ignored, ...input } = assessmentInput(o);
    void _ignored;
    return updateAssessment(await actionWorkspace(o.slug), o.assessmentId, input);
  });
}

export async function archiveAssessmentAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return archiveAssessment(await actionWorkspace(o.slug), o.assessmentId);
  });
}

export async function saveResultsAction(slug: string, input: { assessmentId: string; baseVersion: number; results: ResultInput[] }) {
  return run(async () => saveResults(await actionWorkspace(slug), input));
}

export async function submitResultsAction(slug: string, input: { assessmentId: string; baseVersion: number; results: ResultInput[] }) {
  return run(async () => submitForReview(await actionWorkspace(slug), input));
}

/** Fresh state after a conflict or a lost response. */
export async function assessmentStateAction(slug: string, assessmentId: string) {
  return run(async () => {
    const v = await getAssessment(await actionWorkspace(slug), assessmentId);
    return {
      version: v.assessment.version,
      status: v.assessment.results_status,
      results: v.rows.map((r) => ({ personId: r.person_id, score: r.score, mark: r.mark, comment: r.comment })),
    };
  });
}

export async function approveResultsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return approveResults(await actionWorkspace(o.slug), { assessmentId: o.assessmentId, comment: o.comment });
  });
}

export async function returnResultsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return returnResults(await actionWorkspace(o.slug), { assessmentId: o.assessmentId, comment: o.comment ?? "" });
  });
}

export async function publishResultsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return publishResults(await actionWorkspace(o.slug), { assessmentId: o.assessmentId });
  });
}

export async function amendResultAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return amendResult(await actionWorkspace(o.slug), { resultId: o.resultId, score: o.score, mark: o.mark, reason: o.reason ?? "" });
  });
}

// ───────────── Schemes ─────────────

export async function saveSchemeAction(slug: string, schemeId: string | null, input: SchemeInput) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    if (schemeId) {
      await updateScheme(ctx, schemeId, input);
      return { id: schemeId };
    }
    return createScheme(ctx, input);
  });
}

export async function loadExampleSchemeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const t = await getT();
    return loadExampleScheme(await actionWorkspace(o.slug), t("gradebook.schemes.exampleName"));
  });
}

export async function setDefaultSchemeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return setDefaultScheme(await actionWorkspace(o.slug), o.schemeId);
  });
}

export async function archiveSchemeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return archiveScheme(await actionWorkspace(o.slug), o.schemeId);
  });
}

export async function assignSectionSchemeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return assignSchemeToSection(await actionWorkspace(o.slug), { sectionId: o.sectionId, schemeId: o.schemeId });
  });
}
