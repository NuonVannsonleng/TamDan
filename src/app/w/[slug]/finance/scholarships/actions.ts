"use server";
// Scholarship actions. The service checks module, permission, campus and separation of duties.
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { archiveScholarship, awardScholarship, createScholarship, endAward, searchLearners, updateScholarship } from "@/server/services/fees";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function saveScholarshipAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(str(fd, "slug"));
    const input = { name: str(fd, "name"), kind: str(fd, "kind"), percent: str(fd, "percent"), amount: str(fd, "amount"), currency: str(fd, "currency") };
    const id = str(fd, "scholarshipId");
    if (id) await updateScholarship(ctx, id, input);
    else await createScholarship(ctx, input);
  });
}

export async function archiveScholarshipAction(fd: FormData) {
  return run(async () => archiveScholarship(await actionWorkspace(str(fd, "slug")), str(fd, "scholarshipId")));
}

export async function awardAction(fd: FormData) {
  return run(async () =>
    awardScholarship(await actionWorkspace(str(fd, "slug")), { scholarshipId: str(fd, "scholarshipId"), personId: str(fd, "personId"), startDate: str(fd, "startDate"), reason: str(fd, "reason") }),
  );
}

export async function endAwardAction(fd: FormData) {
  return run(async () => endAward(await actionWorkspace(str(fd, "slug")), str(fd, "awardId"), { endDate: str(fd, "endDate"), reason: str(fd, "reason") }));
}

export async function searchLearnersAction(slug: string, q: string) {
  return run(async () => searchLearners(await actionWorkspace(slug), q, 10));
}
