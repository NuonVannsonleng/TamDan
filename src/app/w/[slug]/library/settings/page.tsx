import { notFound } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Alert, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { getLibrarySettings, isBorrower, type LibrarySettings } from "@/server/services/library";
import { saveSettingsAction } from "../actions";
import { LibraryNotice, LibraryTabs } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("library.settings.title") };
}

const FIELDS: [keyof LibrarySettings, number, number][] = [
  ["learner_loan_days", 1, 365],
  ["learner_max_loans", 0, 100],
  ["staff_loan_days", 1, 365],
  ["staff_max_loans", 0, 100],
  ["max_renewals", 0, 20],
  ["hold_days", 1, 30],
];

/** The institution's own lending rules. TamDan only suggests starting values. */
export default async function LibrarySettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const s = await getLibrarySettings(ctx);
  return (
    <>
      <PageHeader title={t("library.settings.title")} description={t("library.settings.intro")} />
      <LibraryTabs slug={slug} active="settings" mine={isBorrower(ctx)} t={t} />
      <div className="max-w-3xl space-y-4">
        {s.suggested && <Alert title={t("library.settings.suggested")}>{t("library.settings.suggestedBody")}</Alert>}
        <Card>
          <CardHeader title={t("library.settings.rules")} description={s.canEdit ? undefined : t("library.error.wholeOnly")} />
          <div className="p-4 sm:p-5">
            {s.canEdit ? (
              <ActionForm action={saveSettingsAction} successMessage={t("common.saved")} className="space-y-4">
                <input type="hidden" name="slug" value={slug} />
                <div className="grid gap-4 sm:grid-cols-2">
                  {FIELDS.map(([k, min, max]) => (
                    <TextField key={k} name={k} type="number" inputMode="numeric" min={min} max={max} label={t(`library.settings.${k}`)} hint={t("library.settings.range", { min, max })} required defaultValue={s[k]} />
                  ))}
                </div>
                <SubmitButton>{t("common.save")}</SubmitButton>
              </ActionForm>
            ) : (
              <DefList items={FIELDS.map(([k]) => [t(`library.settings.${k}`), String(s[k])])} />
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
