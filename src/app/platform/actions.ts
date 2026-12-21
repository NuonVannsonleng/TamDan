"use server";
import { run } from "@/server/action";
import { getCurrentUser } from "@/server/auth/session";
import { setInstitutionStatus } from "@/server/services/platform";

export async function setStatusAction(fd: FormData) {
  return run(async () => {
    const status = fd.get("status") === "suspended" ? "suspended" : "active";
    return setInstitutionStatus(await getCurrentUser(), String(fd.get("id")), status);
  });
}
