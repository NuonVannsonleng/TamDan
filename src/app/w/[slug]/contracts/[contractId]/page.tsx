import Link from "next/link";
import type { ReactNode } from "react";
import { FilePen, Pencil } from "lucide-react";
import { Alert, Card, CardHeader, DefList, LinkButton, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { intlLocale } from "@/lib/i18n";
import { fmtDate } from "../../students/people-ui";
import { cancelContractAction, endContractAction, signContractAction } from "../actions";
import { loadContract } from "../load";
import { hoursText, payText, PhaseBadge } from "../parts";

export const metadata = { title: "Contract" };

export default async function ContractPage({ params }: { params: Promise<{ slug: string; contractId: string }> }) {
  const { slug, contractId } = await params;
  const ctx = await getWorkspace(slug);
  const c = await loadContract(ctx, contractId);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/contracts`;
  const manager = c.viewer === "manager";
  const own = c.person_id === ctx.personId;
  const mayEdit = manager && !own;
  const openAfterLeaving = manager && c.status === "signed" && c.employment_end !== null && (c.end_date === null || c.end_date > c.employment_end);
  const items: [string, ReactNode][] = [
    [t("workforce.contracts.field.reference"), <span key="r" className="font-mono">{c.reference}</span>],
    [t("people.field.jobTitle"), c.job_title],
    [t("people.field.employmentType"), t(`people.employmentType.${c.employment_type}`)],
    [t("workforce.contracts.field.hours"), hoursText(c.hours_per_week)],
    [t("people.field.startDate"), fmtDate(c.start_date, locale)],
    [t("people.field.endDate"), c.end_date ? fmtDate(c.end_date, locale) : t("workforce.contracts.noEnd")],
    [t("workforce.contracts.field.pay"), <span key="p" className="tabular-nums">{payText(t, c)}</span>],
    [t("workforce.contracts.signedOn"), c.signed_on ? fmtDate(c.signed_on, locale) : t("workforce.contracts.notSigned")],
  ];
  if (c.end_reason) items.push([t("workforce.contracts.endReason"), c.end_reason]);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={c.id} />
      <input type="hidden" name="version" value={c.version} />
    </>
  );

  return (
    <>
      <PageHeader
        title={manager ? c.display_name : t("workforce.contracts.mine")}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {manager && <span className="font-mono text-xs">{c.employee_number}</span>}
            <PhaseBadge phase={c.phase} t={t} />
          </span>
        }
        back={manager ? { href: base, label: t("workforce.contracts.title") } : { href: `${base}/mine`, label: t("workforce.contracts.mine") }}
        actions={
          mayEdit && (
            <>
              {c.status === "draft" && (
                <LinkButton href={`${base}/${c.id}/edit`} variant="secondary">
                  <Pencil aria-hidden className="h-4 w-4" />
                  {t("common.edit")}
                </LinkButton>
              )}
              {c.status === "signed" && !c.next_id && (
                <LinkButton href={`${base}/${c.id}/amend`} variant="secondary">
                  <FilePen aria-hidden className="h-4 w-4" />
                  {t("workforce.contracts.amend")}
                </LinkButton>
              )}
            </>
          )
        }
      />
      {openAfterLeaving && (
        <Alert tone="warning" className="mb-4">
          {t("workforce.contracts.leftNote", { date: fmtDate(c.employment_end, locale) })}
        </Alert>
      )}
      {manager && own && (
        <Alert tone="info" className="mb-4">
          {t("workforce.contracts.ownNote")}
        </Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t("workforce.contracts.details")} description={c.status === "signed" ? t("workforce.contracts.fixedNote") : undefined} />
            <div className="space-y-4 p-4 sm:p-5">
              <DefList items={items} />
              {c.supersedes_id && (
                <p className="text-sm">
                  {t("workforce.contracts.replaces")}{" "}
                  <Link href={`${base}/${c.supersedes_id}`} className="font-medium text-brand-800 hover:underline">
                    {c.supersedes_reference}
                  </Link>
                </p>
              )}
              {c.next_id && (
                <p className="text-sm">
                  {t(c.next_status === "signed" ? "workforce.contracts.replacedByLink" : "workforce.contracts.amendmentDraft")}{" "}
                  <Link href={`${base}/${c.next_id}`} className="font-medium text-brand-800 hover:underline">
                    {c.next_reference}
                  </Link>
                </p>
              )}
            </div>
          </Card>
          {c.terms && (
            <Card>
              <CardHeader title={t("workforce.contracts.field.terms")} />
              <p className="whitespace-pre-wrap break-words p-4 text-sm sm:p-5">{c.terms}</p>
            </Card>
          )}
          {manager && (
            <p className="flex flex-wrap gap-x-4 text-sm">
              <Link href={`${base}?person=${c.person_id}`} className="inline-flex min-h-10 items-center text-brand-700 hover:underline">
                {t("workforce.contracts.allOfPerson")}
              </Link>
              {moduleEnabled(ctx, "employees") && can(ctx, "employees.view") && (
                <Link href={`/w/${slug}/employees/${c.person_id}`} className="inline-flex min-h-10 items-center text-brand-700 hover:underline">
                  {t("workforce.contracts.employeeRecord")}
                </Link>
              )}
            </p>
          )}
          {c.older_note && <Alert tone="info">{t("workforce.contracts.olderNote")}</Alert>}
        </div>
        <div className="space-y-5">
          {mayEdit && c.status === "draft" && (
            <Card>
              <CardHeader title={t("workforce.contracts.signTitle")} description={t("workforce.contracts.signBody")} />
              <div className="space-y-5 p-4 sm:p-5">
                <ActionForm action={signContractAction} confirm={t("workforce.contracts.signConfirm")} className="space-y-3">
                  {hidden}
                  <TextField name="signedOn" type="date" label={t("workforce.contracts.signedOn")} required max={ctx.today} defaultValue={ctx.today} />
                  {c.supersedes_id && <p className="text-sm text-ink-muted">{t("workforce.contracts.signEndsOld", { reference: c.supersedes_reference })}</p>}
                  <SubmitButton>{t("workforce.contracts.sign")}</SubmitButton>
                </ActionForm>
                <ActionForm action={cancelContractAction} confirm={t("workforce.contracts.cancelConfirm")}>
                  {hidden}
                  <SubmitButton variant="secondary">{t("workforce.contracts.cancelDraft")}</SubmitButton>
                </ActionForm>
              </div>
            </Card>
          )}
          {mayEdit && c.status === "signed" && c.phase !== "ended" && (
            <Card>
              <CardHeader title={t("workforce.contracts.endTitle")} description={t("workforce.contracts.endBody")} />
              <div className="p-4 sm:p-5">
                <ActionForm action={endContractAction} confirm={t("workforce.contracts.endConfirm")} successMessage={t("common.saved")} className="space-y-3">
                  {hidden}
                  <TextField name="endDate" type="date" label={t("workforce.contracts.lastDay")} required min={c.start_date} max={c.end_date ?? undefined} />
                  <TextareaField name="reason" label={t("workforce.contracts.endReason")} hint={t("workforce.contracts.endReasonHint")} required maxLength={500} rows={3} />
                  <SubmitButton variant="secondary">{t("workforce.contracts.end")}</SubmitButton>
                </ActionForm>
              </div>
            </Card>
          )}
          {manager && <p className="text-xs text-ink-muted">{t("workforce.contracts.noSignature")}</p>}
        </div>
      </div>
    </>
  );
}
