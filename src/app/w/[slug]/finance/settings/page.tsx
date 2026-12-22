import { Alert, Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canManageDefinitions, getFinanceSettings } from "@/server/services/fees";
import { Denied } from "../invoices/ui";
import { saveFinanceSettingsAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getT())("fees.settings.title") };
}

export default async function FinanceSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.settings.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const s = await getFinanceSettings(ctx);
  return (
    <>
      <PageHeader title={t("fees.settings.title")} description={t("fees.settings.intro")} back={{ href: `/w/${slug}/finance`, label: t("fees.overview.title") }} />
      <Card className="max-w-3xl space-y-5 p-4 sm:p-6">
        {canManageDefinitions(ctx) ? (
          <>
            <Alert tone="warning">{t("fees.settings.warning")}</Alert>
            <ActionForm action={saveFinanceSettingsAction} className="space-y-5" successMessage={t("common.saved")}>
              <input type="hidden" name="slug" value={slug} />
              <TextareaField name="paymentInstructions" label={t("fees.settings.instructions")} hint={t("fees.settings.instructionsHint")} maxLength={2000} rows={6} defaultValue={s.paymentInstructions ?? ""} />
              <TextareaField name="receiptNote" label={t("fees.settings.receiptNote")} hint={t("fees.settings.receiptNoteHint")} maxLength={1000} rows={3} defaultValue={s.receiptNote ?? ""} />
              <SubmitButton>{t("common.save")}</SubmitButton>
            </ActionForm>
          </>
        ) : (
          <>
            <Alert tone="info">{t("fees.error.wholeInstitutionOnly")}</Alert>
            {(
              [
                [t("fees.settings.instructions"), s.paymentInstructions],
                [t("fees.settings.receiptNote"), s.receiptNote],
              ] as const
            ).map(([k, v]) => (
              <section key={k}>
                <h2 className="text-sm font-semibold text-ink">{k}</h2>
                <p className="mt-1 whitespace-pre-line break-words text-sm text-ink">{v ?? t("common.notSet")}</p>
              </section>
            ))}
          </>
        )}
      </Card>
    </>
  );
}
