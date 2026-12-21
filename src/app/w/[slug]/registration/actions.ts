"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { addPrerequisite, addSection, checkAdd, dropSection, overrideAdd, overrideDrop, removePrerequisite, saveWindow } from "@/server/services/registration";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

/** Learner add. The request key is made once per attempt so a retry never registers twice. */
export async function addSectionAction(slug: string, input: { sectionId: string; requestKey: string }) {
  return run(async () => addSection(await actionWorkspace(slug), input));
}

export async function dropSectionAction(slug: string, input: { enrollmentId: string; requestKey: string }) {
  return run(async () => dropSection(await actionWorkspace(slug), input));
}

/** Staff preview of the checks an exception would override. */
export async function checkAddAction(slug: string, input: { sectionId: string; personId: string }) {
  return run(async () => checkAdd(await actionWorkspace(slug), input));
}

export async function saveWindowAction(fd: FormData) {
  return run(async () => saveWindow(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function addPrerequisiteAction(fd: FormData) {
  return run(async () => addPrerequisite(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function removePrerequisiteAction(fd: FormData) {
  return run(async () => removePrerequisite(await actionWorkspace(slugOf(fd)), String(fd.get("id") ?? "")));
}

export async function overrideAddAction(fd: FormData) {
  return run(async () => overrideAdd(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function overrideDropAction(fd: FormData) {
  return run(async () => overrideDrop(await actionWorkspace(slugOf(fd)), formObject(fd)));
}
