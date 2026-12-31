"use server";
import { formObject, run } from "@/server/action";
import { getWorkspace } from "@/server/workspace";
import { erasePerson } from "@/server/services/personal-data";

export async function erasePersonAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return erasePerson(await getWorkspace(o.slug), { personId: o.personId, typedName: o.typedName, understood: o.understood === "on" });
  });
}
