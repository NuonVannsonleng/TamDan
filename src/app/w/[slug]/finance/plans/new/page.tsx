import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canManageDefinitions, planOptions } from "@/server/services/fees";
import { Denied } from "../../invoices/ui";
import { PlanForm } from "../plan-form";

export async function generateMetadata() {
  return { title: (await getT())("fees.plan.new") };
}

export default async function NewPlanPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees") || !canManageDefinitions(ctx)) return <Denied title={t("fees.plan.new")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const { periods, programs } = await planOptions(ctx);
  const opt = (r: { id: string; name: string }) => ({ value: r.id, label: r.name });
  return (
    <>
      <PageHeader title={t("fees.plan.new")} description={t("fees.plan.newIntro")} back={{ href: `/w/${slug}/finance/plans`, label: t("fees.plan.title") }} />
      <Card className="p-4 sm:p-6">
        <PlanForm
          slug={slug}
          initial={{ name: "", currency: ctx.institution.currency, periodId: "", programId: "", description: "", items: [], installments: [] }}
          periods={periods.map(opt)}
          programs={programs.map(opt)}
        />
      </Card>
    </>
  );
}
