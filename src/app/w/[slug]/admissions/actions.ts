"use server";
// Admissions staff actions. Every service re-checks module, permission and campus scope; ids from
// the client are never trusted for authorisation.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { createCycle, decideApplication, enrollApplicant, setCycleStatus, updateCycle } from "@/server/services/admissions";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

function cycleInput(fd: FormData) {
  const o = formObject(fd);
  return {
    name: o.name ?? "",
    campusId: o.campusId ?? "",
    programId: o.programId ?? "",
    opensOn: o.opensOn ?? "",
    closesOn: o.closesOn ?? "",
    capacity: o.capacity ?? "",
    instructions: o.instructions ?? "",
  };
}

export async function createCycleAction(fd: FormData) {
  return run(async () => createCycle(await actionWorkspace(slugOf(fd)), cycleInput(fd)));
}

export async function updateCycleAction(fd: FormData) {
  return run(async () => updateCycle(await actionWorkspace(slugOf(fd)), str(fd, "cycleId"), cycleInput(fd)));
}

export async function setCycleStatusAction(fd: FormData) {
  return run(async () => setCycleStatus(await actionWorkspace(slugOf(fd)), str(fd, "cycleId"), str(fd, "status")));
}

export async function decideApplicationAction(fd: FormData) {
  return run(async () =>
    decideApplication(await actionWorkspace(slugOf(fd)), str(fd, "applicationId"), {
      to: str(fd, "to"),
      note: str(fd, "note"),
      version: str(fd, "version"),
      override: str(fd, "override"),
      overrideReason: str(fd, "overrideReason"),
    }),
  );
}

export async function enrollApplicantAction(fd: FormData) {
  return run(async () =>
    enrollApplicant(await actionWorkspace(slugOf(fd)), str(fd, "applicationId"), {
      version: str(fd, "version"),
      studentNumber: str(fd, "studentNumber"),
      startDate: str(fd, "startDate"),
      sectionId: str(fd, "sectionId"),
      invite: str(fd, "invite"),
    }),
  );
}
