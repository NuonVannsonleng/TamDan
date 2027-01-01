import { notFound } from "next/navigation";
import { MailX } from "lucide-react";
import { Alert, buttonClass, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { DELIVERY_FILTERS, getBatch, listDeliveries, type BatchView } from "@/server/services/messaging";
import type { TFn } from "@/lib/i18n";
import { fmtDateTime } from "../../attendance/format";
import { firstParam } from "../../classes/labels";
import { fieldCls, hrefWith, Pagination } from "../../students/people-ui";
import { CancelButton, RetryButton } from "../buttons";
import { batchTitle, ChannelName, CountBadges, DeliveryBadge, MessagingOff, SimulatedNote } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("messaging.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

function audienceLines(t: TFn, a: NonNullable<BatchView["audience"]>): string[] {
  return [
    a.sections.length ? t("messaging.batch.sections", { names: a.sections.join(", ") }) : a.campuses.length ? t("messaging.batch.campuses", { names: a.campuses.join(", ") }) : t("messaging.batch.everyone"),
    a.roles.length ? t("messaging.batch.roles", { names: a.roles.map((r) => t(`role.${r}`)).join(", ") }) : t("messaging.batch.allRoles"),
  ];
}

const filterLabel = (t: TFn, f: (typeof DELIVERY_FILTERS)[number]) => (f === "waiting" ? t("messaging.batch.waiting") : t(`messaging.status.${f}`));

export default async function BatchPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: SP }) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "messaging")) return <MessagingOff title={t("messaging.title")} t={t} />;
  if (!can(ctx, "messaging.manage")) notFound();
  const locale = await getLocale();
  const when = (d: Date | string) => fmtDateTime(locale, d, ctx.institution.timezone);
  const b = await getBatch(ctx, id).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const status = firstParam(sp.status) ?? "";
  const list = b.kind === "broadcast" ? await listDeliveries(ctx, b.id, { status, page: Number(firstParam(sp.page)) }) : null;
  const base = `/w/${slug}/messages`;
  return (
    <>
      <PageHeader
        title={<span className="break-words">{batchTitle(t, b)}</span>}
        description={[t("messaging.batch.sentOn", { time: when(b.created_at) }), b.author && t("messaging.list.by", { name: b.author })].filter(Boolean).join(" · ")}
        back={{ href: base, label: t("messaging.batch.back") }}
      />
      <SimulatedNote t={t} demo={ctx.institution.is_demo} />
      <div className="space-y-5">
        {b.cancelled_at && <Alert tone="info">{t("messaging.batch.cancelledOn", { time: when(b.cancelled_at) })}</Alert>}
        {b.kind === "notice" && (
          <Alert tone="info" title={t("messaging.batch.noticeTitle")}>
            {t("messaging.batch.noticeBody")}
          </Alert>
        )}
        <Card aria-labelledby="totals-title">
          <CardHeader id="totals-title" title={t("messaging.batch.totals")} />
          <div className="space-y-4 p-4 sm:p-5">
            <CountBadges counts={b} t={t} />
            {b.reasons.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-ink">{t("messaging.batch.why")}</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink">
                  {b.reasons.map((r) => (
                    <li key={`${r.channel}-${r.status}-${r.reason}`}>
                      {t("messaging.batch.whyRow", { channel: t(`messaging.channel.${r.channel}`), reason: t(`messaging.reason.${r.reason}`) })}: {r.count}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap items-start gap-3">
              {!b.cancelled_at && b.failed > 0 && <RetryButton slug={slug} target={{ batchId: b.id }} which="failed" size="md" label={t("messaging.batch.retryFailed", { n: b.failed })} />}
              {!b.cancelled_at && b.uncertain > 0 && (
                <RetryButton slug={slug} target={{ batchId: b.id }} which="uncertain" size="md" label={t("messaging.batch.retryUncertain", { n: b.uncertain })} confirm={t("messaging.batch.duplicateConfirm")} />
              )}
              {b.kind === "broadcast" && <CancelButton slug={slug} batchId={b.id} waiting={b.waiting} sent={b.sent} cancelled={!!b.cancelled_at} />}
            </div>
          </div>
        </Card>
        {b.audience && (
          <Card aria-labelledby="wording-title">
            <CardHeader id="wording-title" title={t("messaging.batch.wording")} />
            <div className="space-y-3 p-4 text-sm sm:p-5">
              <p className="whitespace-pre-wrap break-words text-ink">{b.body}</p>
              <div className="border-t border-line pt-3">
                <h3 className="font-semibold text-ink">{t("messaging.batch.audience")}</h3>
                {audienceLines(t, b.audience).map((line) => (
                  <p key={line} className="break-words text-ink-muted">
                    {line}
                  </p>
                ))}
              </div>
            </div>
          </Card>
        )}
        {list && (
          <Card aria-labelledby="deliveries-title">
            <CardHeader id="deliveries-title" title={t("messaging.batch.deliveries")} />
            <form method="get" action={`${base}/${b.id}`} className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div>
                <label htmlFor="dl-status" className="mb-1 block text-sm font-medium text-ink">
                  {t("messaging.batch.filter")}
                </label>
                <select id="dl-status" name="status" defaultValue={status} className={fieldCls}>
                  <option value="">{t("messaging.batch.all")}</option>
                  {DELIVERY_FILTERS.map((f) => (
                    <option key={f} value={f}>
                      {filterLabel(t, f)}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={buttonClass("secondary")}>
                {t("common.filter")}
              </button>
            </form>
            {list.rows.length ? (
              <ul className="divide-y divide-line">
                {list.rows.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0 text-sm">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="break-words font-medium text-ink">{d.name}</span>
                        <DeliveryBadge status={d.status} t={t} />
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 break-all text-ink-muted">
                        <ChannelName channel={d.channel} t={t} />
                        {d.address}
                      </p>
                      {d.reason && <p className="mt-0.5 break-words text-ink">{t(`messaging.reason.${d.reason}`)}</p>}
                      {(d.attempts > 0 || d.next_attempt_at || d.sent_at) && (
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {[
                            d.attempts > 0 && t("messaging.batch.attempts", { n: d.attempts }),
                            d.sent_at && t("messaging.batch.sentOn", { time: when(d.sent_at) }),
                            d.next_attempt_at && t("messaging.batch.nextTry", { time: when(d.next_attempt_at) }),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                      {d.history.length > 0 && (
                        <details className="mt-1">
                          <summary className="inline-flex min-h-10 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline">{t("messaging.batch.history")}</summary>
                          <ol className="list-decimal space-y-0.5 pl-5 text-xs text-ink-muted">
                            {d.history.map((h, i) => (
                              <li key={i}>{[when(h.at), t(`messaging.batch.attempt.${h.outcome}`), h.reason && t(`messaging.reason.${h.reason}`)].filter(Boolean).join(" · ")}</li>
                            ))}
                          </ol>
                        </details>
                      )}
                    </div>
                    {!b.cancelled_at && (d.status === "failed" || d.status === "uncertain") && (
                      <RetryButton slug={slug} target={{ deliveryId: d.id }} which={d.status} label={t("messaging.batch.retry")} confirm={d.status === "uncertain" ? t("messaging.batch.duplicateOne") : undefined} />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={MailX} title={t("messaging.batch.empty")} />
            )}
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(`${base}/${b.id}`, { status, page: p > 1 ? p : "" })} />
          </Card>
        )}
      </div>
    </>
  );
}
