"use server";
// Progression server actions. Every service re-checks module, permission and campus scope; ids
// from the browser are never trusted for authorisation.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import {
  addManualResult,
  applyPromotionRun,
  cancelPromotionRun,
  createPromotionRun,
  finalizeSection,
  generateReportCard,
  generateSectionReportCards,
  publishDraftCards,
  publishReportCard,
  saveDecisions,
  withdrawReportCard,
  withdrawResult,
} from "@/server/services/progression";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const ws = (fd: FormData) => actionWorkspace(str(fd, "slug"));

export async function finalizeAction(fd: FormData) {
  return run(async () => finalizeSection(await ws(fd), { sectionId: str(fd, "sectionId"), fingerprint: str(fd, "fingerprint") || undefined }));
}

export async function manualResultAction(fd: FormData) {
  return run(async () => {
    const { slug: _slug, ...o } = formObject(fd);
    void _slug;
    return addManualResult(await ws(fd), o);
  });
}

export async function withdrawResultAction(fd: FormData) {
  return run(async () => withdrawResult(await ws(fd), { resultId: str(fd, "resultId"), reason: str(fd, "reason") }));
}

export async function generateCardAction(fd: FormData) {
  return run(async () => generateReportCard(await ws(fd), { personId: str(fd, "personId"), periodId: str(fd, "periodId"), comment: str(fd, "comment") }));
}

export async function generateSectionCardsAction(fd: FormData) {
  return run(async () => generateSectionReportCards(await ws(fd), { sectionId: str(fd, "sectionId"), periodId: str(fd, "periodId") }));
}

export async function publishCardAction(fd: FormData) {
  return run(async () => publishReportCard(await ws(fd), { id: str(fd, "id"), version: str(fd, "version") || undefined }));
}

export async function publishDraftsAction(fd: FormData) {
  return run(async () => publishDraftCards(await ws(fd), { periodId: str(fd, "periodId"), sectionId: str(fd, "sectionId") }));
}

export async function withdrawCardAction(fd: FormData) {
  return run(async () => withdrawReportCard(await ws(fd), { id: str(fd, "id"), reason: str(fd, "reason") }));
}

export async function createRunAction(fd: FormData) {
  return run(async () =>
    createPromotionRun(await ws(fd), {
      fromSectionId: str(fd, "fromSectionId"),
      effectiveDate: str(fd, "effectiveDate"),
      toPeriodId: str(fd, "toPeriodId"),
      promoteSectionId: str(fd, "promoteSectionId"),
      repeatSectionId: str(fd, "repeatSectionId"),
      note: str(fd, "note"),
    }),
  );
}

/** Decisions arrive as one row per learner: person, decision.<id>, target.<id>, program.<id>, note.<id>. */
export async function saveDecisionsAction(fd: FormData) {
  return run(async () => {
    const people = fd.getAll("person").map(String);
    const decisions = people.map((id) => ({
      personId: id,
      decision: str(fd, `decision.${id}`),
      targetSectionId: str(fd, `target.${id}`),
      targetProgramId: str(fd, `program.${id}`),
      note: str(fd, `note.${id}`),
    }));
    return saveDecisions(await ws(fd), { runId: str(fd, "runId"), decisions });
  });
}

export async function applyRunAction(fd: FormData) {
  return run(async () => applyPromotionRun(await ws(fd), { runId: str(fd, "runId") }));
}

export async function cancelRunAction(fd: FormData) {
  return run(async () => cancelPromotionRun(await ws(fd), { runId: str(fd, "runId") }));
}
