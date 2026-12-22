"use server";
import { formObject, run } from "@/server/action";
import { deliverSoon } from "@/server/deliver";
import type { WorkspaceCtx } from "@/server/access/context";
import { actionWorkspace } from "@/server/workspace";
import * as library from "@/server/services/library";

/** A copy that becomes free may be set aside for someone, who is told: send that right away. */
function change<T>(slug: string, fn: (ctx: WorkspaceCtx) => Promise<T>) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    const r = await fn(ctx);
    deliverSoon(ctx.institution.id);
    return r;
  });
}

// ───────────── Lending desk ─────────────

export async function findBorrowersAction(slug: string, q: string) {
  return run(async () => library.findBorrowers(await actionWorkspace(slug), String(q)));
}
export async function borrowerAction(slug: string, personId: string) {
  return run(async () => {
    // The desk doesn't need past loans; they stay on the borrower's page.
    const { history: _h, ...view } = await library.getBorrower(await actionWorkspace(slug), String(personId));
    return view;
  });
}
export async function checkLendAction(slug: string, input: { personId: string; code: string }) {
  return change(slug, (ctx) => library.checkLend(ctx, input));
}
export async function lendAction(slug: string, input: { personId: string; code: string; requestKey: string; dueOn: string }) {
  return change(slug, (ctx) => library.lendCopy(ctx, input));
}
export async function findReturnAction(slug: string, code: string) {
  return change(slug, (ctx) => library.findReturn(ctx, String(code)));
}
export async function returnAction(slug: string, loanId: string) {
  return change(slug, (ctx) => library.returnLoan(ctx, String(loanId)));
}
export async function renewAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.renewLoan(ctx, o));
}
export async function loseAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.loseLoan(ctx, o.loanId));
}
export async function remindAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.remindOverdue(ctx, o.personId));
}

// ───────────── Holds ─────────────

export async function placeHoldAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.placeHold(ctx, o.titleId));
}
export async function cancelHoldAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.cancelHold(ctx, o.holdId));
}

// ───────────── Catalogue and rules ─────────────

export async function createTitleAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => library.createTitle(await actionWorkspace(o.slug), o));
}
export async function updateTitleAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => library.updateTitle(await actionWorkspace(o.slug), o.titleId, o));
}
export async function archiveTitleAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.setTitleArchived(ctx, o.titleId, o.archived === "1"));
}
export async function addCopiesAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.addCopies(ctx, o.titleId, o));
}
export async function updateCopyAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.updateCopy(ctx, o.copyId, o));
}
export async function copyStatusAction(fd: FormData) {
  const o = formObject(fd);
  return change(o.slug, (ctx) => library.setCopyStatus(ctx, o.copyId, o.status));
}
export async function saveSettingsAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => library.saveLibrarySettings(await actionWorkspace(o.slug), o));
}
