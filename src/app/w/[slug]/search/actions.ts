"use server";
import { run } from "@/server/action";
import { getWorkspace } from "@/server/workspace";
import { quickSearch } from "@/server/services/quick-search";

/** An action, not a link: the names people look for stay out of addresses and server logs. */
export async function quickSearchAction(slug: string, q: string) {
  return run(async () => quickSearch(await getWorkspace(String(slug)), String(q)));
}
