// Feedback about TamDan itself: from anyone in a workspace to the platform operator, and back.
//
// Rules:
//  - It goes to TamDan. The school can't read it, and the audit log of the school doesn't mention it.
//  - The operator sees the institution, the roles, the page and the kind of device. Never the name.
//  - The address of a record (an id in the page's path) is cut out before anything is saved.
//  - Answered and closed feedback is deleted after a year (tidyFeedback). The privacy page promises that.
import { z } from "zod";
import { one, systemQuery, systemTx } from "../db";
import { conflict, invalid, notFound, zodFields } from "../errors";
import { assertOperator } from "../access/operator";
import type { WorkspaceCtx } from "../access/context";
import { rateLimit } from "../auth/rate-limit";
import { createT, isLocale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { deviceOf, FEEDBACK_KINDS, FEEDBACK_MAX, pageOf, type FeedbackKind } from "@/lib/feedback";
import { audit } from "./audit";
import type { UserRow } from "./accounts";

export type FeedbackStatus = "open" | "answered" | "closed";
export interface MyFeedback {
  id: string;
  kind: FeedbackKind;
  message: string;
  status: FeedbackStatus;
  reply: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const schema = z.object({
  kind: z.enum(FEEDBACK_KINDS, "feedback.error.kind"),
  message: z.string().trim().min(3, "feedback.error.message").max(FEEDBACK_MAX),
  page: z.string().max(500).optional(),
  requestKey: z.string().min(8).max(100),
});

/** Works in a read-only workspace too: a school whose trial ended may have the most to say. */
export async function sendFeedback(ctx: WorkspaceCtx, input: unknown, meta: { userAgent?: string; locale: string }): Promise<void> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const d = r.data;
  await rateLimit(`feedback:${ctx.user.id}`, 10, 3600);
  await systemQuery(
    `insert into feedback (institution_id, user_id, roles, kind, message, page, device, locale, request_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (user_id, request_key) do nothing`,
    [ctx.institution.id, ctx.user.id, [...ctx.roles].sort(), d.kind, d.message, pageOf(d.page ?? ""), deviceOf(meta.userAgent ?? ""), meta.locale, d.requestKey],
  );
}

/** The person's own messages from this workspace, newest first. */
export async function myFeedback(ctx: WorkspaceCtx): Promise<MyFeedback[]> {
  return systemQuery("select id, kind, message, status, reply, created_at, decided_at from feedback where institution_id=$1 and user_id=$2 order by created_at desc limit 50", [ctx.institution.id, ctx.user.id]);
}

// ───────────── The platform operator's side ─────────────

export interface OperatorFeedback extends MyFeedback {
  institution_id: string;
  institution_name: string;
  is_demo: boolean;
  roles: string[];
  page: string | null;
  device: string | null;
  locale: string;
}
export const FEEDBACK_FILTERS = ["open", "problem", "idea", "praise", "all"] as const;
export type FeedbackFilter = (typeof FEEDBACK_FILTERS)[number];
const PAGE_SIZE = 25;

export async function operatorFeedback(user: UserRow | null, o: { filter: FeedbackFilter; page?: number; institutionId?: string }) {
  assertOperator(user);
  const kind = (FEEDBACK_KINDS as readonly string[]).includes(o.filter) ? o.filter : null;
  const page = Math.max(1, Math.trunc(o.page ?? 1) || 1);
  const where = "($1::text is null or f.kind=$1) and ($2::boolean is false or f.status='open') and ($3::uuid is null or f.institution_id=$3)";
  const params = [kind, o.filter === "open", o.institutionId ?? null];
  const [rows, [{ n }]] = await Promise.all([
    systemQuery<OperatorFeedback>(
      `select f.id, f.kind, f.message, f.status, f.reply, f.created_at, f.decided_at, f.institution_id, f.roles, f.page, f.device, f.locale, i.name as institution_name, i.is_demo
         from feedback f join institutions i on i.id=f.institution_id where ${where}
        order by (f.status='open') desc, case when f.status='open' then f.created_at end, f.created_at desc limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
      params,
    ),
    systemQuery<{ n: number }>(`select count(*)::int as n from feedback f where ${where}`, params),
  ]);
  return { rows, total: n, page, pageSize: PAGE_SIZE };
}

export async function countOpenFeedback(user: UserRow | null): Promise<number> {
  assertOperator(user);
  return (await systemQuery<{ n: number }>("select count(*)::int as n from feedback where status='open'"))[0].n;
}

const idOf = (id: unknown): string => {
  const r = z.string().uuid().safeParse(id);
  if (!r.success) throw notFound();
  return r.data;
};

/** The person finds the answer under "Your feedback", with a notice in their inbox. */
export async function answerFeedback(user: UserRow | null, input: { id: unknown; reply: unknown }): Promise<void> {
  assertOperator(user);
  const id = idOf(input.id);
  const reply = z.string().trim().min(1, "v.required").max(FEEDBACK_MAX).safeParse(input.reply);
  if (!reply.success) throw invalid({ reply: "v.required" });
  await systemTx(async (tx) => {
    const f = await one<{ institution_id: string; user_id: string; language: string }>(
      tx,
      `update feedback f set status='answered', reply=$2, decided_by=$3, decided_at=now() from institutions i
        where f.id=$1 and f.status='open' and i.id=f.institution_id returning f.institution_id, f.user_id, i.language`,
      [id, reply.data, user.id],
    );
    if (!f) throw conflict("feedback.error.closed");
    const t = createT(messagesFor(isLocale(f.language) ? f.language : "en"));
    const a = (await one<{ id: string }>(
      tx,
      `insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key, kind, template_key, params, link_path)
       values ($1,$2,$3,'{}',1,$4,now(),$5,'notice','feedback.notice','{}','/feedback') returning id`,
      [f.institution_id, t("feedback.notice.title"), t("feedback.notice.body"), user.id, `feedback-${id}`],
    ))!;
    await tx.query("insert into inbox_items (institution_id, announcement_id, user_id) values ($1,$2,$3)", [f.institution_id, a.id, f.user_id]);
    await audit(tx, null, "feedback.answered", "feedback", id, {}, user.id);
  });
}

/** Done, without an answer. */
export async function closeFeedback(user: UserRow | null, id: unknown): Promise<void> {
  assertOperator(user);
  await systemTx(async (tx) => {
    const r = await one(tx, "update feedback set status='closed', decided_by=$2, decided_at=now() where id=$1 and status='open' returning id", [idOf(id), user.id]);
    if (!r) throw conflict("feedback.error.closed");
    await audit(tx, null, "feedback.closed", "feedback", String(id), {}, user.id);
  });
}

export async function tidyFeedback(): Promise<void> {
  await systemQuery("delete from feedback where decided_at < now() - interval '1 year'");
}
