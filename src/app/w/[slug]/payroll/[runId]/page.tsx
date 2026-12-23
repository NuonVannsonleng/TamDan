import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, UsersRound } from "lucide-react";
import { Alert, buttonClass, Card, CardHeader, DefList, EmptyState, PageHeader, Stat } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { getRun } from "@/server/services/payroll";
import { formatMoney } from "@/lib/money";
import { intlLocale } from "@/lib/i18n";
import { fmtDate, fmtDateTime } from "../../students/people-ui";
import { payText } from "../../contracts/parts";
import { approveRunAction, cancelRunAction, generateLineAction, returnRunAction, submitRunAction } from "../actions";
import { FlagBadge, payrollGate, ReviewNotice, RunBadge, trimDays } from "../parts";

export const metadata = { title: "Payroll run" };

export default async function RunPage({ params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const denied = payrollGate(ctx, t);
  if (denied) return denied;
  const v = await getRun(ctx, runId).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const { run } = v;
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/payroll`;
  const money = (n: number) => formatMoney(n, run.currency);
  const when = (d: Date | null) => fmtDateTime(d, locale, ctx.institution.timezone);
  const draft = run.status === "draft";
  const inReview = run.status === "in_review";
  const flagged = v.lines.filter((l) => l.flags.some((f) => f !== "own_line")).length;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="runId" value={run.id} />
      <input type="hidden" name="version" value={run.version} />
    </>
  );

  return (
    <>
      <PageHeader
        title={<span className="break-words">{run.name}</span>}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {t("workforce.contracts.range", { from: fmtDate(run.period_start, locale), to: fmtDate(run.period_end, locale) })}
            <RunBadge status={run.status} t={t} />
          </span>
        }
        back={{ href: base, label: t("workforce.payroll.title") }}
        actions={
          run.status === "approved" && (
            // A plain link: the browser downloads the file and the server records the export.
            <a href={`/api/w/${slug}/payroll/${run.id}/export`} className={buttonClass("primary")} download>
              <Download aria-hidden className="h-4 w-4" />
              {t("workforce.payroll.export")}
            </a>
          )
        }
      />
      <ReviewNotice t={t} />
      {draft && run.review_note && (
        <Alert tone="warning" className="mb-4" title={t("workforce.payroll.returned")}>
          <span className="whitespace-pre-wrap break-words">{run.review_note}</span>
        </Alert>
      )}
      {v.overlapping.length > 0 && run.status !== "cancelled" && (
        <Alert tone="warning" className="mb-4">
          {t("workforce.payroll.overlapping")}{" "}
          {v.overlapping.map((o, i) => (
            <span key={o.id}>
              {i > 0 && ", "}
              <Link href={`${base}/${o.id}`} className="font-medium underline">
                {o.name}
              </Link>
            </span>
          ))}
        </Alert>
      )}
      {run.status === "approved" && (
        <Alert tone="success" className="mb-4" title={t("workforce.payroll.approvedTitle")}>
          {t("workforce.payroll.approvedBody")} {run.last_exported_at ? t("workforce.payroll.lastExported", { time: when(run.last_exported_at) }) : t("workforce.payroll.neverExported")}
        </Alert>
      )}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat label={t("workforce.payroll.gross")} value={money(v.totals.grossMinor)} />
        <Stat label={t("workforce.payroll.deductions")} value={money(v.totals.deductionsMinor)} />
        <Stat label={t("workforce.payroll.net")} value={money(v.totals.netMinor)} hint={t("workforce.payroll.people", { count: v.lines.length })} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t("workforce.payroll.lines")} description={flagged ? t("workforce.payroll.flagged", { count: flagged }) : t("workforce.payroll.linesIntro")} />
            {v.lines.length === 0 ? (
              <EmptyState icon={UsersRound} title={t("workforce.payroll.noLines")} body={t("workforce.payroll.noLinesBody")} />
            ) : (
              <ul className="divide-y divide-line">
                {v.lines.map((l) => (
                  <li key={l.id}>
                    <Link href={`${base}/${run.id}/${l.id}`} className="block px-4 py-3 hover:bg-surface-2 sm:px-5">
                      <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                        <span className="min-w-0">
                          <span className="block break-words font-medium text-brand-800">{l.display_name}</span>
                          <span className="block text-xs text-ink-muted">
                            {l.employee_number} · {payText(t, { pay_basis: l.pay_basis, pay_amount_minor: l.rate_minor, currency: run.currency })}
                            {l.units !== null && ` · ${t(`workforce.payroll.units.${l.pay_basis}`, { units: l.units })}`}
                          </span>
                        </span>
                        <span className="text-right text-sm tabular-nums">
                          <span className="block text-ink-muted">
                            {money(l.gross_minor)} − {money(l.deductions_minor)}
                          </span>
                          <strong className={l.net_minor < 0 ? "text-danger" : undefined}>{money(l.net_minor)}</strong>
                        </span>
                      </span>
                      {l.flags.length > 0 && (
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {l.flags.map((f) => (
                            <FlagBadge key={f} flag={f} t={t} />
                          ))}
                        </span>
                      )}
                      {(Number(l.unpaid_leave_days) > 0 || Number(l.days_absent) > 0) && (
                        <span className="mt-1 block text-xs text-ink-muted">{t("workforce.payroll.awayDays", { unpaid: trimDays(l.unpaid_leave_days), absent: trimDays(l.days_absent) })}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader
              title={t("workforce.payroll.leftOut", { count: v.leftOut.length })}
              description={t(draft || inReview ? "workforce.payroll.leftOutIntro" : "workforce.payroll.leftOutLater")}
            />
            {v.leftOut.length === 0 ? (
              <p className="p-4 text-sm text-ink-muted sm:px-5">{t("workforce.payroll.nobodyLeftOut")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {v.leftOut.map((e) => (
                  <li key={e.person_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
                    <span className="min-w-0">
                      <span className="block break-words font-medium">
                        {e.display_name} <span className="font-normal text-ink-muted">({e.employee_number})</span>
                      </span>
                      <span className="block text-ink-muted">{t(`workforce.payroll.reason.${e.reason}`, { currency: run.currency })}</span>
                    </span>
                    {draft && e.reason === "not_included" && (
                      <ActionForm action={generateLineAction}>
                        {hidden}
                        <input type="hidden" name="personId" value={e.person_id} />
                        <SubmitButton size="sm" variant="secondary" className="min-h-10">
                          {t("workforce.payroll.include")}
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card className="self-start">
          <CardHeader title={t("workforce.payroll.review")} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("workforce.payroll.payDate"), fmtDate(run.pay_date, locale)],
                [t("workforce.currency"), run.currency],
                [t("workforce.payroll.preparedBy"), run.prepared_name],
                [t("workforce.payroll.submittedBy"), run.submitted_by ? `${run.submitted_name ?? ""} · ${when(run.submitted_at)}` : null],
                [t("workforce.payroll.approvedBy"), run.approved_by ? `${run.approved_name ?? ""} · ${when(run.approved_at)}` : null],
              ]}
            />
            {draft && (
              <ActionForm action={submitRunAction} confirm={t("workforce.payroll.submitConfirm")}>
                {hidden}
                <SubmitButton className="w-full">{t("workforce.payroll.submit")}</SubmitButton>
              </ActionForm>
            )}
            {v.approval === "own_work" && <Alert tone="info">{t("workforce.payroll.error.selfApproval")}</Alert>}
            {v.approval === "allowed" && (
              <ActionForm action={approveRunAction} confirm={t("workforce.payroll.approveConfirm")}>
                {hidden}
                <SubmitButton className="w-full">{t("workforce.payroll.approve")}</SubmitButton>
              </ActionForm>
            )}
            {inReview && (
              <ActionForm action={returnRunAction} className="space-y-3">
                {hidden}
                <TextareaField name="note" label={t("workforce.payroll.returnNote")} required maxLength={1000} rows={3} />
                <SubmitButton variant="secondary" className="w-full">
                  {t("workforce.payroll.return")}
                </SubmitButton>
              </ActionForm>
            )}
            {(draft || inReview) && (
              <ActionForm action={cancelRunAction} confirm={t("workforce.payroll.cancelConfirm")}>
                {hidden}
                <SubmitButton variant="ghost" className="w-full">
                  {t("workforce.payroll.cancel")}
                </SubmitButton>
              </ActionForm>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
