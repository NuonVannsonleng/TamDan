import Link from "next/link";
import { Badge, Card, CardHeader, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { fmtDay, rowName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { allPlans, openCustomRequests } from "@/server/services/platform-billing";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";

export default async function OperatorPlans() {
  const t = await getT();
  const lang = await getLocale();
  const user = await getCurrentUser();
  const [plans, requests] = await Promise.all([allPlans(user), openCustomRequests(user)]);
  return (
    <>
      <PageHeader title={t("platform.tab.plans")} description={t("platform.plan.intro")} actions={<LinkButton href="/platform/plans/new">{t("platform.plan.add")}</LinkButton>} />
      {requests.length > 0 && (
        <Card className="mb-5">
          <CardHeader title={t("platform.custom.title")} description={t("platform.custom.hint")} />
          <ul className="divide-y divide-line">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 text-sm sm:px-5">
                <div className="min-w-0 max-w-2xl">
                  <Link href={`/platform/institutions/${r.institution_id}`} className="inline-flex min-h-8 items-center font-medium text-brand-700 underline">
                    {r.institution_name}
                  </Link>
                  <p>{t("platform.custom.wants", { students: r.students, campuses: r.campuses, interval: t(`subscription.interval.${r.billing_interval}`) })}</p>
                  {r.note && <p className="mt-1 whitespace-pre-wrap break-words text-ink-muted">{r.note}</p>}
                  <p className="mt-1 text-xs text-ink-muted">{t("platform.custom.asked", { date: fmtDay(new Date(r.created_at).toISOString().slice(0, 10), intlLocale(lang)) })}</p>
                </div>
                <LinkButton size="sm" href={`/platform/plans/new?for=${r.institution_id}`} aria-label={`${t("platform.custom.make")}: ${r.institution_name}`}>
                  {t("platform.custom.make")}
                </LinkButton>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <Table caption={t("platform.tab.plans")}>
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th className="text-right">{t("subscription.interval.month")}</Th>
              <Th className="text-right">{t("subscription.interval.year")}</Th>
              <Th className="text-right">{t("subscription.activeStudents")}</Th>
              <Th className="text-right">{t("subscription.campuses")}</Th>
              <Th className="text-right">{t("platform.plan.using")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id}>
                <Td>
                  <Link href={`/platform/plans/${p.id}`} className="inline-flex min-h-8 items-center font-medium text-brand-700 underline">
                    {rowName(p, lang)}
                  </Link>
                  {p.institution_name && <p className="text-xs text-ink-muted">{t("platform.custom.for", { name: p.institution_name })}</p>}
                </Td>
                <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(p.price_month_minor, p.currency)}</Td>
                <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(p.price_year_minor, p.currency)}</Td>
                <Td className="text-right tabular-nums">{p.student_limit ?? t("subscription.noLimit")}</Td>
                <Td className="text-right tabular-nums">{p.campus_limit ?? t("subscription.noLimit")}</Td>
                <Td className="text-right tabular-nums">{p.institutions}</Td>
                <Td>
                  <Badge tone={p.status === "offered" ? "ok" : "neutral"}>{t(`platform.plan.status.${p.status}`)}</Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
