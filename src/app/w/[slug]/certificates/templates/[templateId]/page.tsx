import { notFound } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { canEditTemplates, getTemplate, type CertificateTemplate } from "@/server/services/certificates";
import { TemplateForm } from "../../client";
import { CertificatesOff } from "../../parts";
import { templateSamples } from "../form-props";

export async function generateMetadata() {
  return { title: (await getT())("certificates.template.edit") };
}

export default async function EditTemplatePage({ params }: { params: Promise<{ slug: string; templateId: string }> }) {
  const { slug, templateId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  if (!canEditTemplates(ctx)) notFound();
  let template: CertificateTemplate;
  try {
    template = await getTemplate(ctx, templateId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  if (template.archived) notFound();
  return (
    <>
      <PageHeader title={t("certificates.template.edit")} description={template.name} back={{ href: `/w/${slug}/certificates/templates`, label: t("certificates.tabs.templates") }} />
      <Alert tone="info" className="mb-4">
        {t("certificates.template.frozen")}
      </Alert>
      <TemplateForm slug={slug} institution={ctx.institution.name} template={template} samples={templateSamples(ctx)} defaultLanguage={template.language} />
    </>
  );
}
