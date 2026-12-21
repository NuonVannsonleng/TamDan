// Shown instead of a settings page when the caller's role does not include it.
import { Lock } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getT } from "@/server/i18n";

export async function SettingsNoAccess({ titleKey }: { titleKey: string }) {
  const t = await getT();
  return (
    <>
      <PageHeader title={t(titleKey)} />
      <Card>
        <EmptyState icon={Lock} title={t("people.denied.title")} body={t("people.denied.body")} />
      </Card>
    </>
  );
}
