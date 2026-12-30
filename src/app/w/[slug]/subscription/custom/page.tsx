// The owner asks TamDan for a plan of their own. The operator answers in the platform console.
import { redirect } from "next/navigation";
import { ActionForm, SelectField, SubmitButton, TextareaField, TextField } from "@/components/form";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { can } from "@/server/access/context";
import { getT } from "@/server/i18n";
import { subscriptionOverview } from "@/server/services/subscriptions";
import { getWorkspace } from "@/server/workspace";
import { SettingsNoAccess } from "../../settings/no-access";
import { requestCustomPlanAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getT())("subscription.custom.ask") };
}

export default async function CustomPlanPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "subscription.manage")) return <SettingsNoAccess titleKey="nav.subscription" />;
  const t = await getT();
  const o = await subscriptionOverview(ctx);
  const base = `/w/${slug}/subscription`;
  if (o.customRequest?.status === "open") redirect(base);
  return (
    <>
      <PageHeader back={{ href: base, label: t("nav.subscription") }} title={t("subscription.custom.ask")} description={t("subscription.custom.formIntro")} />
      <Card className="max-w-2xl">
        <ActionForm action={requestCustomPlanAction} redirectTo={base} successMessage={t("subscription.custom.sent")} className="space-y-4 p-4 sm:p-5">
          <input type="hidden" name="slug" value={slug} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="students" label={t("subscription.custom.students")} hint={t("subscription.custom.now", { n: o.usage.students })} required inputMode="numeric" maxLength={7} />
            <TextField name="campuses" label={t("subscription.custom.campuses")} hint={t("subscription.custom.now", { n: o.usage.campuses })} required inputMode="numeric" maxLength={5} defaultValue={Math.max(1, o.usage.campuses)} />
          </div>
          <SelectField
            name="interval"
            label={t("subscription.custom.interval")}
            required
            defaultValue={o.currentPeriod?.billing_interval ?? "month"}
            options={["month", "year"].map((i) => ({ value: i, label: t(`subscription.interval.${i}`) }))}
          />
          <TextareaField name="note" label={t("subscription.custom.note")} hint={t("subscription.custom.noteHint")} maxLength={1000} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton>{t("subscription.custom.send")}</SubmitButton>
            <LinkButton href={base} variant="secondary">
              {t("common.cancel")}
            </LinkButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
