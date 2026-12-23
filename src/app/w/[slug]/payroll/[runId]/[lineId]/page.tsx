import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { getRun } from "@/server/services/payroll";
import { formatMoney, formatPercentBp } from "@/lib/money";
import { payText } from "../../../contracts/parts";
import { generateLineAction, removeLineAction, removeLineItemAction, updateLineAction } from "../../actions";
import { AddItemForm } from "../../client";
import { FlagBadge, payrollGate, ReviewNotice, RunBadge, trimDays } from "../../parts";

export const metadata = { title: "Payroll line" };

export default async function LinePage({ params }: { params: Promise<{ slug: string; runId: string; lineId: string }> }) {
  const { slug, runId, lineId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const denied = payrollGate(ctx, t);
  if (denied) return denied;
  const v = await getRun(ctx, runId).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const l = v.lines.find((x) => x.id === lineId);
  if (!l) notFound();
  const runHref = `/w/${slug}/payroll/${v.run.id}`;
  const money = (n: number) => formatMoney(n, v.run.currency);
  const draft = v.run.status === "draft";
  const rate = payText(t, { pay_basis: l.pay_basis, pay_amount_minor: l.rate_minor, currency: v.run.currency });
  const units = l.units === null ? t("workforce.payroll.notEntered") : t(`workforce.payroll.units.${l.pay_basis}`, { units: l.units });
  const removable = l.items.filter((i) => i.source === "manual" && !i.removedReason);
  const items = [...l.items.filter((i) => i.kind === "earning"), ...l.items.filter((i) => i.kind === "deduction")];
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="runId" value={v.run.id} />
      <input type="hidden" name="lineId" value={l.id} />
      <input type="hidden" name="personId" value={l.person_id} />
      <input type="hidden" name="rev" value={l.rev} />
    </>
  );
  const row = "flex items-start justify-between gap-4 px-4 py-3 text-sm sm:px-5";
  const figure = "shrink-0 text-right tabular-nums";

  return (
    <>
      <PageHeader
        title={<span className="break-words">{l.display_name}</span>}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{l.employee_number}</span>
            <RunBadge status={v.run.status} t={t} />
          </span>
        }
        back={{ href: runHref, label: v.run.name }}
      />
      <ReviewNotice t={t} />
      {l.flags.length > 0 && (
        <ul className="mb-5 space-y-2">
          {l.flags.map((f) => (
            <li key={f} className="rounded-lg border border-line bg-white px-4 py-3 text-sm">
              <FlagBadge flag={f} t={t} />
              <p className="mt-1 text-ink">{t(`workforce.payroll.flagHelp.${f}`)}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t("workforce.payroll.calculation")} />
            {/* A definition list instead of a table: it fits a phone without sideways scrolling. */}
            <dl className="divide-y divide-line">
              <div className={row}>
                <dt className="min-w-0">
                  {t("workforce.payroll.base")}
                  <span className="block text-xs text-ink-muted">{l.pay_basis === "monthly" ? rate : `${rate} × ${units}`}</span>
                </dt>
                <dd className={figure}>{money(l.base_minor)}</dd>
              </div>
              {items.map((i) => (
                <div key={i.id} className={`${row} ${i.removedReason ? "text-ink-muted" : ""}`}>
                  <dt className="min-w-0 break-words">
                    <span className={i.removedReason ? "line-through" : undefined}>{i.name}</span>{" "}
                    <Badge tone={i.kind === "earning" ? "brand" : "navy"}>{t(`workforce.payroll.${i.kind}`)}</Badge>
                    {i.percentBp != null && <span className="block text-xs text-ink-muted">{t("workforce.payroll.ofBase", { percent: formatPercentBp(i.percentBp) })}</span>}
                    {i.source === "manual" && <span className="block text-xs text-ink-muted">{t("workforce.payroll.manualReason", { reason: i.reason })}</span>}
                    {i.removedReason && <span className="block text-xs">{t("workforce.payroll.removedReason", { reason: i.removedReason })}</span>}
                  </dt>
                  <dd className={`${figure} ${i.removedReason ? "line-through" : ""}`}>
                    {i.kind === "deduction" && "− "}
                    {money(i.amountMinor)}
                  </dd>
                </div>
              ))}
              <div className={row}>
                <dt>{t("workforce.payroll.gross")}</dt>
                <dd className={figure}>{money(l.gross_minor)}</dd>
              </div>
              <div className={row}>
                <dt>{t("workforce.payroll.deductions")}</dt>
                <dd className={figure}>− {money(l.deductions_minor)}</dd>
              </div>
              <div className={`${row} font-semibold`}>
                <dt>{t("workforce.payroll.net")}</dt>
                <dd className={`${figure} ${l.net_minor < 0 ? "text-danger" : ""}`}>{money(l.net_minor)}</dd>
              </div>
            </dl>
          </Card>
          {draft && (
            <Card>
              <CardHeader title={t("workforce.payroll.addItem")} description={t("workforce.payroll.addItemIntro")} />
              <div className="space-y-5 p-4 sm:p-5">
                <AddItemForm slug={slug} runId={v.run.id} lineId={l.id} rev={l.rev} requestKey={randomUUID()} currency={v.run.currency} />
                {removable.map((i) => (
                  <details key={i.id} className="border-t border-line pt-2">
                    <summary className="flex min-h-10 cursor-pointer items-center break-words text-sm text-brand-700">{t("workforce.payroll.removeItem", { name: i.name })}</summary>
                    <ActionForm action={removeLineItemAction} className="space-y-3 pt-1">
                      {hidden}
                      <input type="hidden" name="itemId" value={i.id} />
                      <TextField name="reason" label={t("people.common.reason")} required maxLength={300} autoComplete="off" />
                      <SubmitButton size="sm" variant="secondary" className="min-h-10">
                        {t("common.remove")}
                      </SubmitButton>
                    </ActionForm>
                  </details>
                ))}
              </div>
            </Card>
          )}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title={t("workforce.payroll.record")} description={t("workforce.payroll.recordIntro")} />
            <div className="p-4 sm:p-5">
              <DefList
                items={[
                  [
                    t("workforce.contracts.contract"),
                    <Link key="c" href={`/w/${slug}/contracts/${l.contract_id}`} className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline">
                      {l.contract_reference}
                    </Link>,
                  ],
                  [t("workforce.payroll.daysPresent"), trimDays(l.days_present)],
                  [t("workforce.payroll.daysAbsent"), trimDays(l.days_absent)],
                  [t("workforce.payroll.paidLeave"), trimDays(l.paid_leave_days)],
                  [t("workforce.payroll.unpaidLeave"), trimDays(l.unpaid_leave_days)],
                ]}
              />
              {!draft && l.note && <p className="mt-4 whitespace-pre-wrap break-words text-sm">{l.note}</p>}
            </div>
          </Card>
          {draft ? (
            <Card>
              <CardHeader title={t("workforce.payroll.editLine")} />
              <div className="space-y-5 p-4 sm:p-5">
                <ActionForm key={l.rev} action={updateLineAction} className="space-y-3">
                  {hidden}
                  {l.pay_basis !== "monthly" && (
                    <TextField
                      name="units"
                      label={t(`workforce.payroll.unitsLabel.${l.pay_basis}`)}
                      hint={t(`workforce.payroll.unitsHint.${l.pay_basis}`)}
                      required
                      inputMode="decimal"
                      autoComplete="off"
                      defaultValue={l.units ?? ""}
                    />
                  )}
                  <TextareaField name="note" label={t("workforce.payroll.note")} hint={t("workforce.payroll.noteHint")} maxLength={500} rows={3} defaultValue={l.note ?? ""} />
                  <SubmitButton>{t("common.save")}</SubmitButton>
                </ActionForm>
                <div className="space-y-2 border-t border-line pt-4">
                  <ActionForm action={generateLineAction} redirectTo={runHref} confirm={t("workforce.payroll.regenerateConfirm")}>
                    {hidden}
                    <SubmitButton variant="secondary" className="w-full">
                      {t("workforce.payroll.regenerate")}
                    </SubmitButton>
                  </ActionForm>
                  <ActionForm action={removeLineAction} redirectTo={runHref} confirm={t("workforce.payroll.removeLineConfirm")}>
                    {hidden}
                    <SubmitButton variant="ghost" className="w-full">
                      {t("workforce.payroll.removeLine")}
                    </SubmitButton>
                  </ActionForm>
                </div>
              </div>
            </Card>
          ) : (
            <Alert tone="info">{t("workforce.payroll.lineFixed")}</Alert>
          )}
        </div>
      </div>
    </>
  );
}
