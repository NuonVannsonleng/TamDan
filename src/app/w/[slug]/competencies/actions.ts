"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { AppError } from "@/server/errors";
import { createCompetency, recordOutcome, setCompetencyArchived, updateCompetency } from "@/server/services/competencies";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

/** New competency. The "scope" field is "course:<id>" or "program:<id>". */
export async function createCompetencyAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const [kind, id] = String(o.scope ?? "").split(":");
    try {
      return await createCompetency(await actionWorkspace(slugOf(fd)), {
        ...o,
        courseId: kind === "course" ? id : "",
        programId: kind === "program" ? id : "",
      });
    } catch (e) {
      // The form has one "belongs to" field for both ids.
      if (e instanceof AppError && e.fields && (e.fields.courseId || e.fields.programId)) e.fields = { ...e.fields, scope: e.fields.courseId ?? e.fields.programId };
      throw e;
    }
  });
}

export async function updateCompetencyAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return updateCompetency(await actionWorkspace(slugOf(fd)), o.id, { code: o.code, title: o.title, description: o.description, sort: o.sort || undefined });
  });
}

export async function archiveCompetencyAction(fd: FormData) {
  return run(async () => setCompetencyArchived(await actionWorkspace(slugOf(fd)), String(fd.get("id") ?? ""), fd.get("archived") === "1"));
}

export async function recordOutcomeAction(fd: FormData) {
  return run(async () => recordOutcome(await actionWorkspace(slugOf(fd)), formObject(fd)));
}
