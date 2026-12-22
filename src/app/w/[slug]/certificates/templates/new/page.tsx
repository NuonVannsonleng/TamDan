import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canEditTemplates } from "@/server/services/certificates";
import { TemplateForm } from "../../client";
import { CertificatesOff } from "../../parts";
import { templateSamples } from "../form-props";

export async function generateMetadata() {
  return { title: (await getT())("certificates.template.new") };
}

export default async function NewTemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  if (!canEditTemplates(ctx)) notFound();
  return (
    <>
      <PageHeader title={t("certificates.template.new")} description={t("certificates.notOfficial")} back={{ href: `/w/${slug}/certificates/templates`, label: t("certificates.tabs.templates") }} />
      <TemplateForm slug={slug} institution={ctx.institution.name} requestKey={randomUUID()} samples={templateSamples(ctx)} defaultLanguage={ctx.institution.language === "km" ? "km" : "en"} />
    </>
  );
}
