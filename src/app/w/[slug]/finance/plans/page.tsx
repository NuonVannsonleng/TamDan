import Link from "next/link";
import { ListChecks, Plus } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canManageDefinitions, listPlans } from "@/server/services/fees";
import { Denied, Money, PlanStatusBadge } from "../invoices/ui";

export async function generateMetadata() {
  return { title: (await getT())("fees.plan.title") };
}

export default async function PlansPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.plan.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const plans = await listPlans(ctx);
  const base = `/w/${slug}/finance/plans`;
  const create = canManageDefinitions(ctx) ? (
    <LinkButton href={`${base}/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("fees.plan.new")}
    </LinkButton>
  ) : undefined;
  return (
    <>
      <PageHeader title={t("fees.plan.title")} description={t("fees.plan.intro")} actions={create} />
      <Card>
        {plans.length === 0 ? (
          <EmptyState icon={ListChecks} title={t("fees.plan.empty")} body={t("fees.plan.emptyBody")} actions={create} />
        ) : (
          <ul className="divide-y divide-line">
            {plans.map((p) => (
              <li key={p.id}>
                <Link href={`${base}/${p.id}`} className="flex min-h-11 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block break-words font-medium text-ink">{p.name}</span>
                    <span className="block break-words text-sm text-ink-muted">{[p.period_name, p.program_name].filter(Boolean).join(" · ") || t("fees.plan.anyone")}</span>
                    <span className="block text-xs text-ink-muted">{t("fees.plan.billedCount", { count: p.billed })}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <Money minor={p.total_minor} currency={p.currency} className="font-semibold text-ink" />
                    <PlanStatusBadge status={p.status} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
