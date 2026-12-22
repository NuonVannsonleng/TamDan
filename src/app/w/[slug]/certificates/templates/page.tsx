import Link from "next/link";
import { notFound } from "next/navigation";
import { Archive, ArchiveRestore, FilePlus2, FileText, Pencil } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canEditTemplates, listTemplates, type CertificateTemplate } from "@/server/services/certificates";
import { archiveTemplateAction } from "../actions";
import { CertificatesOff, CertificateTabs } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("certificates.tabs.templates") };
}

export default async function TemplatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  if (!can(ctx, "certificates.manage")) notFound();
  const edit = canEditTemplates(ctx);
  const all = await listTemplates(ctx);
  const active = all.filter((x) => !x.archived);
  const archived = all.filter((x) => x.archived);
  const base = `/w/${slug}/certificates/templates`;
  const create = edit ? (
    <LinkButton href={`${base}/new`}>
      <FilePlus2 aria-hidden className="h-4 w-4" />
      {t("certificates.template.new")}
    </LinkButton>
  ) : undefined;
  const row = (x: CertificateTemplate) => (
    <li key={x.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
      <div className="min-w-0 max-w-2xl">
        <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
          <span className="min-w-0 break-words">{x.name}</span>
          <Badge>{t(`lang.${x.language}`)}</Badge>
        </p>
        <p lang={x.language} className="mt-1 break-words text-sm text-ink">
          {x.title}
        </p>
        <p lang={x.language} className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-sm text-ink-muted">
          {x.body}
        </p>
      </div>
      {edit && (
        <div className="flex flex-wrap gap-2">
          {!x.archived && (
            <Link href={`${base}/${x.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-white px-4 text-sm font-medium text-ink hover:bg-surface-2">
              <Pencil aria-hidden className="h-4 w-4" />
              {t("common.edit")}
              <span className="sr-only">: {x.name}</span>
            </Link>
          )}
          <ActionButton action={archiveTemplateAction} variant="ghost" size="md" confirm={x.archived ? undefined : t("certificates.template.archiveConfirm")} hidden={{ slug, templateId: x.id, archived: x.archived ? "0" : "1" }}>
            {x.archived ? <ArchiveRestore aria-hidden className="h-4 w-4" /> : <Archive aria-hidden className="h-4 w-4" />}
            {t(x.archived ? "certificates.template.restore" : "certificates.template.archive")}
            <span className="sr-only">: {x.name}</span>
          </ActionButton>
        </div>
      )}
    </li>
  );
  return (
    <>
      <PageHeader title={t("certificates.tabs.templates")} description={t(edit ? "certificates.template.intro" : "certificates.error.templatesWhole")} actions={create} />
      <CertificateTabs slug={slug} active="templates" t={t} />
      <div className="space-y-5">
        <Card>
          {active.length === 0 ? (
            <EmptyState icon={FileText} title={t("certificates.template.empty")} body={t(edit ? "certificates.template.emptyBody" : "certificates.list.askTemplate")} actions={create} />
          ) : (
            <ul className="divide-y divide-line">{active.map(row)}</ul>
          )}
        </Card>
        {archived.length > 0 && (
          <Card>
            <CardHeader title={t("certificates.template.archived")} />
            <ul className="divide-y divide-line">{archived.map(row)}</ul>
          </Card>
        )}
      </div>
    </>
  );
}
