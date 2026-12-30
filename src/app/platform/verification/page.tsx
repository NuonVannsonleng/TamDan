import { BadgeCheck } from "lucide-react";
import { ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { Alert, Badge, Card, CardHeader, DefList, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { Tick } from "@/components/verified";
import { intlLocale } from "@/lib/i18n";
import { verifiedKindKey } from "@/lib/verified";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { openVerifications, verifiedInstitutions } from "@/server/services/verification";
import { declineVerificationAction, removeVerificationAction, verifyInstitutionAction } from "../actions";

export default async function OperatorVerification() {
  const user = await getCurrentUser();
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const [open, verified] = await Promise.all([openVerifications(user), verifiedInstitutions(user)]);
  const day = (d: Date) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(d));
  return (
    <>
      <PageHeader title={t("verification.tab")} description={t("verification.op.intro")} />
      <div className="space-y-5">
        {open.length === 0 && (
          <Card>
            <EmptyState icon={BadgeCheck} title={t("verification.op.none")} />
          </Card>
        )}
        {open.map((v) => (
          <Card key={v.id}>
            <CardHeader title={v.institution_name} description={`${v.slug} · ${t(`type.${v.type}`)} · ${v.country}`} actions={v.is_demo && <Badge tone="warn">{t("platform.demo")}</Badge>} />
            <div className="grid gap-6 p-4 sm:p-5 lg:grid-cols-2">
              <div className="space-y-4">
                <DefList
                  items={[
                    [t("verification.number"), v.registration_number],
                    [t("verification.issuer"), v.issuer],
                    [t("verification.contact"), v.contact],
                    [t("verification.op.asked"), day(v.created_at)],
                  ]}
                />
                <a href={`/platform/verification/${v.id}/document`} target="_blank" rel="noreferrer" className="block">
                  <img src={`/platform/verification/${v.id}/document`} alt={t("verification.op.documentOf", { name: v.institution_name })} className="max-h-80 w-auto max-w-full rounded-xl border border-line" />
                  <span className="mt-1 inline-flex min-h-8 items-center text-sm text-brand-700 underline">{t("verification.op.openDocument")}</span>
                </a>
              </div>
              <div className="space-y-5">
                {v.current_name !== v.institution_name ? (
                  <Alert tone="warning">{t("verification.op.renamed", { name: v.current_name })}</Alert>
                ) : (
                  <ActionForm action={verifyInstitutionAction} successMessage={t("verification.op.done")} className="space-y-3">
                    <input type="hidden" name="id" value={v.id} />
                    <CheckboxField name="documentChecked" label={t("verification.op.checkDocument", { name: v.institution_name })} />
                    <CheckboxField name="contactChecked" label={t("verification.op.checkContact")} hint={t("verification.op.checkContactHint")} />
                    <SubmitButton>
                      {t("verification.op.verify")}
                      <span className="sr-only">: {v.institution_name}</span>
                    </SubmitButton>
                  </ActionForm>
                )}
                <ActionForm action={declineVerificationAction} successMessage={t("platform.saved")} className="space-y-3 border-t border-line pt-5">
                  <input type="hidden" name="id" value={v.id} />
                  <TextField name="reason" label={t("platform.custom.declineReason")} required maxLength={300} />
                  <SubmitButton variant="secondary">
                    {t("verification.op.decline")}
                    <span className="sr-only">: {v.institution_name}</span>
                  </SubmitButton>
                </ActionForm>
                <p className="text-sm text-ink-muted">{t("verification.op.deleted")}</p>
              </div>
            </div>
          </Card>
        ))}
        {verified.length > 0 && (
          <Card>
            <CardHeader title={t("verification.op.verified")} />
            <Table caption={t("verification.op.verified")}>
              <thead>
                <tr>
                  <Th>{t("common.name")}</Th>
                  <Th>{t("verification.number")}</Th>
                  <Th>{t("verification.op.since")}</Th>
                  <Th>{t("verification.op.remove")}</Th>
                </tr>
              </thead>
              <tbody>
                {verified.map((v) => (
                  <tr key={v.id}>
                    <Td>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {v.institution_name} {v.current_name === v.institution_name && <Tick className="h-4 w-4" />}
                      </span>
                      <p className="text-xs text-ink-muted">{v.current_name === v.institution_name ? t(verifiedKindKey(v.type)) : t("verification.op.hidden", { name: v.current_name })}</p>
                    </Td>
                    <Td>
                      {v.registration_number}
                      <p className="text-xs text-ink-muted">{v.issuer}</p>
                    </Td>
                    <Td className="whitespace-nowrap">{day(v.decided_at!)}</Td>
                    <Td>
                      <ActionForm action={removeVerificationAction} confirm={t("verification.op.removeConfirm", { name: v.institution_name })} successMessage={t("platform.saved")} className="flex min-w-60 flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={v.id} />
                        <TextField name="reason" label={t("subscription.reason")} required maxLength={300} className="flex-1" />
                        <SubmitButton variant="secondary">
                          {t("common.remove")}
                          <span className="sr-only">: {v.institution_name}</span>
                        </SubmitButton>
                      </ActionForm>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </div>
    </>
  );
}
