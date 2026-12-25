import { ScrollText } from "lucide-react";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT, getLocale } from "@/server/i18n";
import { can } from "@/server/access/context";
import { SettingsNoAccess } from "../no-access";
import { listAudit } from "@/server/services/members";
import { historyLabel } from "../../students/history-card";
import { intlLocale } from "@/lib/i18n";

export const metadata = { title: "Audit log" };

export default async function AuditPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ page?: string }> }) {
  const { slug } = await params;
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "audit.view")) return <SettingsNoAccess titleKey="audit.title" />;
  const t = await getT();
  const fmt = new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "medium", timeStyle: "short", timeZone: ctx.institution.timezone });
  const rows = await listAudit(ctx, { limit: 50, offset: (page - 1) * 50 });
  return (
    <>
      <PageHeader title={t("audit.title")} description={t("audit.intro")} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={ScrollText} title={t("audit.empty")} />
        ) : (
          <Table caption={t("audit.title")}>
            <thead>
              <tr>
                <Th>{t("audit.when")}</Th>
                <Th>{t("audit.event")}</Th>
                <Th>{t("audit.actor")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">{fmt.format(new Date(r.created_at))}</Td>
                  <Td>
                    <p className="font-medium text-ink">{historyLabel(t, r.action)}</p>
                    <details className="text-xs text-ink-muted">
                      <summary className="inline-flex min-h-8 cursor-pointer items-center">{t("audit.details")}</summary>
                      <code className="break-all">
                        {r.action} {Object.keys(r.details).length > 0 && JSON.stringify(r.details)}
                      </code>
                    </details>
                  </Td>
                  <Td>{r.actor_name ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <nav className="mt-4 flex gap-2" aria-label={t("common.pages")}>
        {page > 1 && <a className="text-sm text-brand-700 underline" href={`?page=${page - 1}`}>{t("common.previous")}</a>}
        {rows.length === 50 && <a className="text-sm text-brand-700 underline" href={`?page=${page + 1}`}>{t("common.next")}</a>}
      </nav>
    </>
  );
}
