import Link from "next/link";
import { Activity, Building2 } from "lucide-react";
import { Badge, Card, CardHeader, DefList, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { fmtDay, invoicePlanName, PlanStateBadge } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { intlLocale } from "@/lib/i18n";
import { serviceHealth } from "@/server/services/platform";
import { INSTITUTION_FILTERS, operatorInstitutionList, type InstitutionFilter } from "@/server/services/platform-billing";
import { Tick } from "@/components/verified";
import { verifiedKindKey } from "@/lib/verified";
import { ListFilters, Pager } from "./list-nav";

export default async function PlatformConsole({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; page?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const t = await getT();
  const lang = await getLocale();
  const filter: InstitutionFilter = INSTITUTION_FILTERS.find((f) => f === sp.filter) ?? "all";
  const q = sp.q ?? "";
  const [list, health] = await Promise.all([operatorInstitutionList(user, { q, filter, page: Number(sp.page) || 1 }), serviceHealth(user)]);
  return (
    <>
      <PageHeader title={t("platform.institutions")} description={t("platform.intro")} />
      <ListFilters path="/platform" q={q} filter={filter} filters={INSTITUTION_FILTERS} labelPrefix="platform.filter" searchLabel={t("platform.searchInstitutions")} t={t} />
      <Card>
        {list.rows.length === 0 ? (
          <EmptyState icon={Building2} title={t("platform.noInstitutions")} />
        ) : (
          <Table caption={t("platform.institutions")}>
            <thead>
              <tr>
                <Th>{t("common.name")}</Th>
                <Th>{t("platform.plan.one")}</Th>
                <Th>{t("platform.endsOn")}</Th>
                <Th className="text-right">{t("subscription.activeStudents")}</Th>
                <Th className="text-right">{t("platform.members")}</Th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <Link href={`/platform/institutions/${i.id}`} className="inline-flex min-h-8 items-center font-medium text-brand-700 underline">
                      {i.name}
                    </Link>
                    {i.verified && (
                      <span className="ml-1.5 inline-block align-middle">
                        <Tick className="h-4 w-4" />
                        <span className="sr-only">{t(verifiedKindKey(i.type))}</span>
                      </span>
                    )}
                    <p className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">
                      {i.slug} · {t(`type.${i.type}`)}
                      {i.is_demo && <Badge tone="warn">{t("platform.demo")}</Badge>}
                      {i.status === "suspended" && <Badge tone="danger">{t("platform.status.suspended")}</Badge>}
                    </p>
                  </Td>
                  <Td>
                    <PlanStateBadge plan={i} t={t} />
                    {i.plan_name_en && <p className="mt-1 text-xs text-ink-muted">{invoicePlanName(i, lang)}</p>}
                    {i.open_invoice_id && (
                      <Link href={`/platform/invoices/${i.open_invoice_id}`} className="inline-flex min-h-8 items-center text-xs text-brand-700 underline">
                        {t("platform.openInvoice")}
                      </Link>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">{i.ends_on ? fmtDay(i.ends_on, intlLocale(lang)) : "—"}</Td>
                  <Td className="text-right tabular-nums">{i.students}</Td>
                  <Td className="text-right tabular-nums">{i.members}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Pager path="/platform" q={q} filter={filter} page={list.page} pageSize={list.pageSize} total={list.total} t={t} />
      <Card className="mt-6">
        <CardHeader
          title={
            <span className="inline-flex items-center gap-2">
              <Activity aria-hidden className="h-4 w-4" />
              {t("platform.health")}
            </span>
          }
        />
        <div className="p-4 sm:p-5">
          <DefList
            items={[
              [t("platform.engine"), health.engine],
              [t("platform.dbLatency"), `${health.dbLatencyMs} ms`],
              [t("platform.migrations"), String(health.migrations)],
            ]}
          />
        </div>
      </Card>
    </>
  );
}
