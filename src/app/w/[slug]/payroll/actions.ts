"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import * as payroll from "@/server/services/payroll";

const f = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const ctxOf = (fd: FormData) => actionWorkspace(f(fd, "slug"));

export async function createComponentAction(fd: FormData) {
  return run(async () => payroll.createComponent(await ctxOf(fd), formObject(fd)));
}
export async function updateComponentAction(fd: FormData) {
  return run(async () => payroll.updateComponent(await ctxOf(fd), f(fd, "id"), formObject(fd)));
}
export async function archiveComponentAction(fd: FormData) {
  return run(async () => payroll.archiveComponent(await ctxOf(fd), f(fd, "id")));
}
export async function assignComponentAction(fd: FormData) {
  return run(async () => payroll.assignComponent(await ctxOf(fd), formObject(fd)));
}
export async function endAssignmentAction(fd: FormData) {
  return run(async () => payroll.endAssignment(await ctxOf(fd), f(fd, "id"), formObject(fd)));
}
export async function createRunAction(fd: FormData) {
  return run(async () => payroll.createRun(await ctxOf(fd), formObject(fd)));
}
export async function updateLineAction(fd: FormData) {
  return run(async () => payroll.updateLine(await ctxOf(fd), f(fd, "runId"), f(fd, "lineId"), formObject(fd)));
}
export async function addLineItemAction(fd: FormData) {
  return run(async () => payroll.addLineItem(await ctxOf(fd), f(fd, "runId"), f(fd, "lineId"), formObject(fd)));
}
export async function removeLineItemAction(fd: FormData) {
  return run(async () => payroll.removeLineItem(await ctxOf(fd), f(fd, "runId"), f(fd, "lineId"), formObject(fd)));
}
export async function generateLineAction(fd: FormData) {
  return run(async () => payroll.generateLine(await ctxOf(fd), f(fd, "runId"), f(fd, "personId")));
}
export async function removeLineAction(fd: FormData) {
  return run(async () => payroll.removeLine(await ctxOf(fd), f(fd, "runId"), f(fd, "lineId"), formObject(fd)));
}
export async function submitRunAction(fd: FormData) {
  return run(async () => payroll.submitRun(await ctxOf(fd), f(fd, "runId"), formObject(fd)));
}
export async function approveRunAction(fd: FormData) {
  return run(async () => payroll.approveRun(await ctxOf(fd), f(fd, "runId"), formObject(fd)));
}
export async function returnRunAction(fd: FormData) {
  return run(async () => payroll.returnRun(await ctxOf(fd), f(fd, "runId"), formObject(fd)));
}
export async function cancelRunAction(fd: FormData) {
  return run(async () => payroll.cancelRun(await ctxOf(fd), f(fd, "runId"), formObject(fd)));
}
