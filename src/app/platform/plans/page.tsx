import Link from "next/link";
import { Badge, Card, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { rowName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { allPlans } from "@/server/services/platform-billing";
import { formatMoney } from "@/lib/money";

export default async function OperatorPlans() {
  const t = await getT();
  const lang = await getLocale();
  const plans = await allPlans(await getCurrentUser());
  return (
    <>
      <PageHeader title={t("platform.tab.plans")} description={t("platform.plan.intro")} actions={<LinkButton href="/platform/plans/new">{t("platform.plan.add")}</LinkButton>} />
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
