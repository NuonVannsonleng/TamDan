"use server";
import { run } from "@/server/action";
import { getLocale, getT } from "@/server/i18n";
import { actionWorkspace } from "@/server/workspace";
import { setHeart, withdrawPost } from "@/server/services/feed";
import { feedPage } from "./posts";

export async function moreNewsAction(slug: string, before: string) {
  return run(async () => feedPage(await actionWorkspace(slug), await getT(), await getLocale(), String(before)));
}

export async function heartAction(slug: string, postId: string, on: boolean) {
  return run(async () => setHeart(await actionWorkspace(slug), String(postId), on === true));
}

export async function removePostAction(fd: FormData) {
  return run(async () => withdrawPost(await actionWorkspace(String(fd.get("slug") ?? "")), String(fd.get("postId") ?? "")));
}
