import Link from "next/link";
import { MessageSquareHeart } from "lucide-react";
import { ActionButton, ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { Badge, Card, EmptyState, PageHeader, cx } from "@/components/ui";
import { FEEDBACK_MAX } from "@/lib/feedback";
import { intlLocale } from "@/lib/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { FEEDBACK_FILTERS, operatorFeedback, type FeedbackFilter } from "@/server/services/feedback";
import { answerFeedbackAction, closeFeedbackAction } from "../actions";
import { Pager } from "../list-nav";

const TONE = { problem: "danger", idea: "brand", praise: "ok" } as const;

export default async function OperatorFeedbackPage({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const t = await getT();
  const fmt = new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const filter: FeedbackFilter = FEEDBACK_FILTERS.find((f) => f === sp.filter) ?? "open";
  const list = await operatorFeedback(user, { filter, page: Number(sp.page) || 1 });
  return (
    <>
      <PageHeader title={t("feedback.op.tab")} description={t("feedback.op.intro")} />
      <nav aria-label={t("common.filter")} className="mb-4 flex flex-wrap gap-1 text-sm">
        {FEEDBACK_FILTERS.map((f) => (
          <Link
            key={f}
            href={`/platform/feedback?filter=${f}`}
            aria-current={f === filter ? "true" : undefined}
            className={cx("inline-flex min-h-10 items-center rounded-full border px-3", f === filter ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-card")}
          >
            {t(`feedback.op.filter.${f}`)}
          </Link>
        ))}
      </nav>
      {list.rows.length === 0 && (
        <Card>
          <EmptyState icon={MessageSquareHeart} title={t("feedback.op.none")} />
        </Card>
      )}
      <ul className="space-y-4">
        {list.rows.map((f) => (
          <li key={f.id}>
            <Card className="p-4 sm:p-5">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={TONE[f.kind]}>{t(`feedback.kinds.${f.kind}`)}</Badge>
                <Link href={`/platform/institutions/${f.institution_id}`} className="inline-flex min-h-8 items-center font-medium text-brand-700 underline">
                  {f.institution_name}
                </Link>
                {f.is_demo && <Badge tone="warn">{t("platform.demo")}</Badge>}
                {f.status !== "open" && <Badge>{t(`feedback.status.${f.status}`)}</Badge>}
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-ink">{f.message}</p>
              <p className="mt-2 text-sm text-ink-muted">
                {[f.roles.map((r) => t(`role.${r}`)).join(", "), f.page, f.device, t(`feedback.op.language.${f.locale}`), `${fmt.format(new Date(f.created_at))} UTC`].filter(Boolean).join(" · ")}
              </p>
              {f.reply && (
                <div className="mt-3 rounded-xl bg-surface-2 px-4 py-3 text-sm">
                  <p className="font-medium">{t("feedback.op.yourAnswer")}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words">{f.reply}</p>
                </div>
              )}
              {f.status === "open" && (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <ActionForm action={answerFeedbackAction} successMessage={t("feedback.op.sent")} className="space-y-3">
                    <input type="hidden" name="id" value={f.id} />
                    <TextareaField name="reply" label={t("feedback.op.answer")} hint={t("feedback.op.answerHint")} required rows={3} maxLength={FEEDBACK_MAX} />
                    <SubmitButton>
                      {t("feedback.op.send")}
                      <span className="sr-only">: {f.message.slice(0, 60)}</span>
                    </SubmitButton>
                  </ActionForm>
                  <ActionButton action={closeFeedbackAction} hidden={{ id: f.id }} successMessage={t("platform.saved")} variant="ghost" size="md">
                    {t("feedback.op.close")}
                    <span className="sr-only">: {f.message.slice(0, 60)}</span>
                  </ActionButton>
                </div>
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager path="/platform/feedback" q="" filter={filter} page={list.page} pageSize={list.pageSize} total={list.total} t={t} />
    </>
  );
}
