// The owner asks TamDan to check the institution. The operator answers in the platform console.
import { redirect } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { can } from "@/server/access/context";
import { isDemoSite } from "@/server/demo-site";
import { getT } from "@/server/i18n";
import { verificationState } from "@/server/services/verification";
import { getWorkspace } from "@/server/workspace";
import { SettingsNoAccess } from "../no-access";
import { VerificationForm } from "./form";

export async function generateMetadata() {
  return { title: (await getT())("verification.ask") };
}

export default async function VerificationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "ownership.manage")) return <SettingsNoAccess titleKey="verification.ask" />;
  const t = await getT();
  const back = `/w/${slug}/settings`;
  if (ctx.institution.verified_at || (await verificationState(ctx))?.status === "open") redirect(back);
  return (
    <>
      <PageHeader back={{ href: back, label: t("settings.title") }} title={t("verification.ask")} description={t("verification.formIntro")} />
      <div className="max-w-2xl space-y-4">
        {(isDemoSite() || ctx.institution.is_demo) && <Alert tone="warning">{t("verification.demoForm")}</Alert>}
        <Alert tone="info" title={t("verification.nameIs", { name: ctx.institution.name })}>
          {t("verification.nameHint")}
        </Alert>
        <Card>
          <VerificationForm slug={slug} back={back} />
        </Card>
      </div>
    </>
  );
}
