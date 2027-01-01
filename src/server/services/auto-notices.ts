// Short notices that go out by themselves: an absence, a new invoice, a news post. Each school turns them
// on; they start switched off. They reach the TamDan inbox, and with "Email & messages" on also the
// channels a person allows. They never name a learner, a class, a mark or an amount: a phone can be shared.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { invalid } from "../errors";
import { assertCan, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import type { ModuleKey } from "@/lib/templates";
import { addDays } from "@/lib/dates";
import { audit } from "./audit";
import { familyUserIds } from "./family";
import { channelsOf, notifyUsers, queueBatch } from "./messaging-core";

export const AUTO_NOTICES = ["absence", "invoices", "news"] as const;
export type AutoNotice = (typeof AUTO_NOTICES)[number];

const NEEDS: Record<AutoNotice, ModuleKey[]> = {
  absence: ["attendance"],
  invoices: ["fees"],
  // A news post is in the inbox anyway; only the message outside TamDan is extra.
  news: ["announcements", "messaging"],
};
/** The kinds that can work with the modules the institution uses. */
export const possibleNotices = (ctx: WorkspaceCtx) => AUTO_NOTICES.filter((k) => NEEDS[k].every((m) => moduleEnabled(ctx, m)));
export const sendsNotice = (ctx: WorkspaceCtx, kind: AutoNotice) => ctx.institution.auto_notices.includes(kind) && possibleNotices(ctx).includes(kind);

/** Registers sent in much later are bookkeeping: families hear about today and yesterday only. */
const DAYS_BACK = 1;

export async function setAutoNotices(ctx: WorkspaceCtx, kinds: unknown): Promise<void> {
  assertCan(ctx, "institution.manage");
  const r = z.array(z.enum(AUTO_NOTICES)).max(AUTO_NOTICES.length).safeParse(kinds);
  if (!r.success) throw invalid({ kinds: "v.invalid" });
  const possible = possibleNotices(ctx);
  await ctxTx(ctx, async (tx) => {
    const now = (await one<{ auto_notices: AutoNotice[] }>(tx, "select auto_notices from institutions where id=$1 for update", [ctx.institution.id]))!.auto_notices;
    // A kind whose module is off isn't on the form, so its choice stays as it was.
    const next = AUTO_NOTICES.filter((k) => (possible.includes(k) ? r.data.includes(k) : now.includes(k)));
    if (next.join() === AUTO_NOTICES.filter((k) => now.includes(k)).join()) return;
    await tx.query("update institutions set auto_notices=$2 where id=$1", [ctx.institution.id, next]);
    await audit(tx, ctx.institution.id, "institution.settings_updated", "institution", ctx.institution.id, { fields: ["autoNotices"], autoNotices: next });
  });
}

/** One notice for all families of a register, so it says nothing about who else was absent. */
async function tellFamilies(tx: Queryable, ctx: WorkspaceCtx, personIds: string[], what: "absence" | "corrected", date: string) {
  await notifyUsers(tx, ctx, {
    userIds: await familyUserIds(tx, ctx.today, personIds, "can_view_attendance", false),
    template: `messaging.auto.${what}`,
    params: { date },
    linkPath: "/learners",
    dedupeKey: `${what}-${randomUUID()}`, // absence_notices decides who hears it, in the same transaction
  });
}

/** Learners marked absent without an excuse. Their families hear it once a day, however many classes it was. */
export async function noticeAbsent(tx: Queryable, ctx: WorkspaceCtx, personIds: string[], date: string): Promise<void> {
  if (!personIds.length || !sendsNotice(ctx, "absence") || date < addDays(ctx.today, -DAYS_BACK) || date > ctx.today) return;
  const fresh = await many<{ person_id: string }>(
    tx,
    `insert into absence_notices (institution_id, person_id, date) select $1, x, $3 from unnest($2::uuid[]) x order by x
     on conflict (institution_id, person_id, date) do update set told='absent', updated_at=now() where absence_notices.told='corrected' returning person_id`,
    [ctx.institution.id, [...new Set(personIds)], date],
  );
  await tellFamilies(tx, ctx, fresh.map((r) => r.person_id), "absence", date);
}

/** After a correction to present or late: the family hears it if they were told and no other absence is left that day. */
export async function noticeCorrected(tx: Queryable, ctx: WorkspaceCtx, personId: string, date: string): Promise<void> {
  if (!sendsNotice(ctx, "absence")) return;
  const told = await many<{ person_id: string }>(
    tx,
    `update absence_notices n set told='corrected', updated_at=now() where n.person_id=$1 and n.date=$2 and n.told='absent'
        and not exists (select 1 from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
                          join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled'
                         where ae.person_id=$1 and cs.date=$2 and ae.status='absent') returning person_id`,
    [personId, date],
  );
  await tellFamilies(tx, ctx, told.map((r) => r.person_id), "corrected", date);
}

/** New invoices: the learners and the guardians who may see fees. `key` names the invoice or the whole run. */
export async function noticeInvoices(tx: Queryable, ctx: WorkspaceCtx, personIds: string[], key: string): Promise<void> {
  if (!sendsNotice(ctx, "invoices")) return;
  await notifyUsers(tx, ctx, { userIds: await familyUserIds(tx, ctx.today, personIds, "can_view_fees", true), template: "messaging.auto.invoice", params: {}, linkPath: "/fees", dedupeKey: `invoices-${key}` });
}

/** The post itself is already in everybody's inbox, so this only goes outside TamDan. */
export async function noticeNews(tx: Queryable, ctx: WorkspaceCtx, userIds: string[], announcementId: string): Promise<void> {
  const others = userIds.filter((u) => u !== ctx.user.id);
  if (!others.length || !sendsNotice(ctx, "news")) return;
  await queueBatch(tx, ctx, { userIds: others, channels: channelsOf(ctx.institution), requestKey: `news:${announcementId}`, template: { key: "messaging.auto.news", params: {} }, linkPath: "/inbox" });
}
