"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { amendContract, cancelContract, createContract, endContract, signContract, updateContract } from "@/server/services/contracts";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");
const idOf = (fd: FormData) => String(fd.get("id") ?? "");

export async function createContractAction(fd: FormData) {
  return run(async () => createContract(await actionWorkspace(slugOf(fd)), formObject(fd)));
}
export async function updateContractAction(fd: FormData) {
  return run(async () => updateContract(await actionWorkspace(slugOf(fd)), idOf(fd), formObject(fd)));
}
export async function amendContractAction(fd: FormData) {
  return run(async () => amendContract(await actionWorkspace(slugOf(fd)), idOf(fd), formObject(fd)));
}
export async function signContractAction(fd: FormData) {
  return run(async () => signContract(await actionWorkspace(slugOf(fd)), idOf(fd), formObject(fd)));
}
export async function cancelContractAction(fd: FormData) {
  return run(async () => cancelContract(await actionWorkspace(slugOf(fd)), idOf(fd), formObject(fd)));
}
export async function endContractAction(fd: FormData) {
  return run(async () => endContract(await actionWorkspace(slugOf(fd)), idOf(fd), formObject(fd)));
}
