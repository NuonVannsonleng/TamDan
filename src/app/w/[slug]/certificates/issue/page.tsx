import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canEditTemplates, issueOptions } from "@/server/services/certificates";
import { createT } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { fmtDate } from "../../attendance/format";
import { IssueWizard } from "../client";
import { CertificatesOff } from "../parts";
import { sheetLabels } from "../sheet";
import { printedDate } from "../wording";

export async function generateMetadata() {
  return { title: (await getT())("certificates.issue.title") };
}

export default async function IssuePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  if (!can(ctx, "certificates.manage")) notFound();
  const o = await issueOptions(ctx);
  return (
    <>
      <PageHeader title={t("certificates.issue.title")} description={t("certificates.issue.intro")} back={{ href: `/w/${slug}/certificates`, label: t("certificates.title") }} />
      {o.templates.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileText}
            title={t("certificates.template.empty")}
            body={t(canEditTemplates(ctx) ? "certificates.list.templateFirst" : "certificates.list.askTemplate")}
            actions={canEditTemplates(ctx) ? <LinkButton href={`/w/${slug}/certificates/templates/new`}>{t("certificates.template.new")}</LinkButton> : undefined}
          />
        </Card>
      ) : (
        <IssueWizard
          slug={slug}
          institution={ctx.institution.name}
          eventsOn={moduleEnabled(ctx, "events")}
          options={{
            templates: o.templates,
            sections: o.sections.map((s) => ({ value: s.id, label: `${s.name} · ${s.campus_name}` })),
            events: o.events.map((e) => ({ value: e.id, label: `${e.title} · ${fmtDate(locale, e.start_date)} · ${t("certificates.issue.came", { n: e.came })}` })),
            programmes: o.programmes.map((p) => ({ value: p.id, label: p.name })),
          }}
          sheets={{
            en: { labels: sheetLabels(createT(messagesFor("en"))), date: printedDate(ctx.today, "en") },
            km: { labels: sheetLabels(createT(messagesFor("km"))), date: printedDate(ctx.today, "km") },
          }}
        />
      )}
    </>
  );
}
