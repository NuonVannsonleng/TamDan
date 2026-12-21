"use server";
// Applicant actions. The applicant is always the signed-in account; ids from the form only select
// which of the applicant's own applications to act on (the service filters by account).
import { run, formObject } from "@/server/action";
import { getCurrentUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { saveApplication, withdrawApplication } from "@/server/services/admissions";

async function applicant() {
  const u = await getCurrentUser();
  if (!u) throw new AppError("unauthenticated", "error.signInAgain");
  return u;
}

export async function saveApplicationAction(fd: FormData) {
  return run(async () => {
    const user = await applicant();
    const o = formObject(fd);
    const mode = o.mode === "draft" ? "draft" : "submit";
    const r = await saveApplication(
      user,
      o.slug ?? "",
      o.cycleId ?? "",
      {
        givenName: o.givenName ?? "",
        familyName: o.familyName ?? "",
        localName: o.localName ?? "",
        birthDate: o.birthDate ?? "",
        email: o.email ?? "",
        phone: o.phone ?? "",
        guardianName: o.guardianName ?? "",
        guardianPhone: o.guardianPhone ?? "",
        previousSchool: o.previousSchool ?? "",
        statement: o.statement ?? "",
        version: o.version ?? "",
      },
      mode,
    );
    return { status: r.status, version: r.version };
  });
}

export async function withdrawApplicationAction(fd: FormData) {
  return run(async () => {
    const user = await applicant();
    await withdrawApplication(user, String(fd.get("applicationId") ?? ""), { version: String(fd.get("version") ?? "") });
  });
}
