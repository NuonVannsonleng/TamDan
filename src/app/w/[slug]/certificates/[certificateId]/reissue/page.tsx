import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { listProgrammes } from "@/server/services/certificates";
import { createT } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { ReissueForm } from "../../client";
import { loadCertificate } from "../../load";
import { CertificatesOff } from "../../parts";
import { sheetLabels } from "../../sheet";
import { printedDate } from "../../wording";

export async function generateMetadata() {
  return { title: (await getT())("certificates.reissue.title") };
}

export default async function ReissuePage({ params }: { params: Promise<{ slug: string; certificateId: string }> }) {
  const { slug, certificateId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  const c = await loadCertificate(ctx, certificateId);
  if (!c.manage || !c.revoked || c.manage.replaced_by) notFound();
  return (
    <>
      <PageHeader title={t("certificates.reissue.title")} description={t("certificates.reissue.intro", { number: c.number })} back={{ href: `/w/${slug}/certificates/${c.id}`, label: c.number }} />
      <ReissueForm
        slug={slug}
        institution={ctx.institution.name}
        certificateId={c.id}
        programmes={c.manage.needs_programme ? (await listProgrammes(ctx)).map((p) => ({ value: p.id, label: p.name })) : null}
        sheets={{
          en: { labels: sheetLabels(createT(messagesFor("en"))), date: printedDate(ctx.today, "en") },
          km: { labels: sheetLabels(createT(messagesFor("km"))), date: printedDate(ctx.today, "km") },
        }}
      />
    </>
  );
}
