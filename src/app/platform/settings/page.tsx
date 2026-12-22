import { ActionForm, SubmitButton, TextareaField, TextField } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { getPlatformSettings } from "@/server/services/platform-billing";
import { saveSettingsAction } from "../actions";

export default async function PlatformSettingsPage() {
  const t = await getT();
  const s = await getPlatformSettings(await getCurrentUser());
  return (
    <>
      <PageHeader title={t("platform.tab.settings")} description={t("platform.settings.intro")} />
      <Card className="max-w-3xl">
        <ActionForm action={saveSettingsAction} successMessage={t("platform.saved")} className="space-y-6 p-4 sm:p-5">
          <fieldset>
            <legend className="mb-3 font-semibold">{t("platform.settings.days")}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="trialDays" label={t("platform.settings.trialDays")} hint={t("platform.settings.trialHint")} required inputMode="numeric" defaultValue={s.trial_days} />
              <TextField name="graceDays" label={t("platform.settings.graceDays")} hint={t("platform.settings.graceHint")} required inputMode="numeric" defaultValue={s.grace_days} />
              <TextField name="renewalNoticeDays" label={t("platform.settings.noticeDays")} required inputMode="numeric" defaultValue={s.renewal_notice_days} />
              <TextField name="paymentDueDays" label={t("platform.settings.dueDays")} required inputMode="numeric" defaultValue={s.payment_due_days} />
            </div>
          </fieldset>
          <fieldset className="space-y-4">
            <legend className="mb-3 font-semibold">{t("platform.settings.onInvoices")}</legend>
            <TextField name="sellerName" label={t("platform.settings.sellerName")} required defaultValue={s.seller_name} maxLength={120} />
            <TextareaField name="sellerDetails" label={t("platform.settings.sellerDetails")} defaultValue={s.seller_details} maxLength={1000} />
            <TextareaField name="paymentInstructions" label={t("platform.settings.instructions")} hint={t("platform.settings.instructionsHint")} defaultValue={s.payment_instructions} maxLength={2000} />
          </fieldset>
          <SubmitButton>{t("common.save")}</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
