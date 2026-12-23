// KHQR payments as the finance office sees them. "To check" comes first: money that arrived but could
// not be recorded by itself.
import Link from "next/link";
import { CheckCircle2, CircleDashed, CircleX, HandCoins, QrCode, TriangleAlert, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, cx, type BadgeTone } from "@/components/ui";
import { ActionButton, ActionForm, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listOnlinePayments, ONLINE_FILTERS, type OnlinePaymentRow } from "@/server/services/online-payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { Denied, Pager, firstParam, fmtDateTime } from "../payments/ui";
import { resolveReviewAction, retryReviewAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getT())("khqr.list.title") };
}

const LOOK: Record<OnlinePaymentRow["status"], { tone: BadgeTone; icon: LucideIcon }> = {
  waiting: { tone: "navy", icon: CircleDashed },
  paid: { tone: "ok", icon: CheckCircle2 },
  review: { tone: "danger", icon: TriangleAlert },
  resolved: { tone: "neutral", icon: HandCoins },
  expired: { tone: "neutral", icon: CircleX },
};
/** Reasons that can go away, for example once the missing invoice is issued. */
const CAN_RETRY = ["less_owed", "read_only", "not_recorded"];

type SP = Record<string, string | string[] | undefined>;

export default async function OnlinePaymentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("khqr.list.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const locale = intlLocale(await getLocale());
  const filter = ONLINE_FILTERS.find((f) => f === firstParam(sp.show)) ?? "review";
  const list = await listOnlinePayments(ctx, { filter, page: Number(firstParam(sp.page)) || 1 });
  const base = `/w/${slug}/finance`;
  return (
    <>
      <PageHeader back={{ href: `${base}/payments`, label: t("payments.list.title") }} title={t("khqr.list.title")} description={t("khqr.list.intro")} />
      <nav aria-label={t("common.filter")} className="mb-4 flex flex-wrap gap-2 text-sm">
        {ONLINE_FILTERS.map((f) => (
          <Link
            key={f}
            href={`${base}/online?show=${f}`}
            aria-current={f === filter ? "page" : undefined}
            className={cx("inline-flex min-h-10 items-center rounded-full border px-4", f === filter ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white")}
          >
            {t(`khqr.filter.${f}`)}
          </Link>
        ))}
      </nav>
      {!list.rows.length ? (
        <Card>
          <EmptyState icon={QrCode} title={t(filter === "review" ? "khqr.list.noReview" : "khqr.list.empty")} />
        </Card>
      ) : (
        <ul className="space-y-3">
          {list.rows.map((o) => (
            <li key={o.id}>
              <Card className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {o.learner_name} <span className="font-normal text-ink-muted">{o.student_number}</span>
                    </p>
                    <p className="text-sm text-ink-muted">
                      <Link href={`${base}/invoices/${o.invoice_id}`} className="inline-flex min-h-8 items-center text-brand-700 underline">
                        {o.invoice_number}
                      </Link>{" "}
                      {fmtDateTime(o.received_at ?? o.created_at, locale, ctx.institution.timezone)}
                    </p>
                  </div>
                  <div className="space-y-1 text-right">
                    <p className="font-semibold tabular-nums">{formatMoney(o.amount_minor, o.currency)}</p>
                    <Badge tone={LOOK[o.status].tone} icon={LOOK[o.status].icon}>
                      {t(`khqr.status.${o.status}`)}
                    </Badge>
                    {o.test && (
                      <p>
                        <Badge tone="warn">{t("khqr.test")}</Badge>
                      </p>
                    )}
                  </div>
                </div>
                {o.received_at && (
                  <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                    <dt className="text-ink-muted">{t("khqr.list.received")}</dt>
                    <dd className="tabular-nums">{o.received_minor !== null && o.received_currency ? formatMoney(o.received_minor, o.received_currency) : "—"}</dd>
                    <dt className="text-ink-muted">{t("khqr.list.payer")}</dt>
                    <dd className="break-all">{o.payer_account ?? "—"}</dd>
                    <dt className="text-ink-muted">{t("khqr.list.reference")}</dt>
                    <dd className="break-all font-mono text-xs leading-5">{o.bank_reference ?? "—"}</dd>
                  </dl>
                )}
                {o.payment_id && (
                  <Link href={`${base}/receipts/${o.payment_id}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
                    {t("khqr.done.receipt")}
                  </Link>
                )}
                {o.resolution_note && <p className="mt-2 break-words text-sm">{o.resolution_note}</p>}
                {o.status === "review" && (
                  <div className="mt-3 rounded-lg bg-warn-50 p-3 text-sm sm:p-4">
                    <p className="font-medium text-warn">{t(`khqr.reason.${o.review_reason ?? "not_recorded"}`)}</p>
                    {can(ctx, "payments.record") && (
                      <div className="mt-3 space-y-3">
                        {CAN_RETRY.includes(o.review_reason ?? "") && (
                          <ActionButton action={retryReviewAction} hidden={{ slug, id: o.id }}>
                            {t("khqr.list.retry")}
                          </ActionButton>
                        )}
                        <details>
                          <summary className="inline-flex min-h-10 cursor-pointer items-center font-medium text-brand-700">{t("khqr.list.resolve")}</summary>
                          <ActionForm action={resolveReviewAction} className="max-w-lg space-y-3 pt-1">
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="id" value={o.id} />
                            <TextField name="note" label={t("khqr.list.note")} hint={t("khqr.list.noteHint")} required maxLength={500} />
                            <SubmitButton size="sm">{t("khqr.list.resolveButton")}</SubmitButton>
                          </ActionForm>
                        </details>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Pager page={list.page} hasMore={list.page * list.pageSize < list.total} href={(p) => `${base}/online?show=${filter}&page=${p}`} t={t} />
    </>
  );
}
