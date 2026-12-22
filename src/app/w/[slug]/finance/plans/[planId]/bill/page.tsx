import { notFound } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { MAX_BATCH, billingGroups, getPlan } from "@/server/services/fees";
import { formatMoney } from "@/lib/money";
import { Denied } from "../../../invoices/ui";
import { BillWizard } from "./wizard";

export async function generateMetadata() {
  return { title: (await getT())("fees.bill.title") };
}

export default async function BillPlanPage({ params }: { params: Promise<{ slug: string; planId: string }> }) {
  const { slug, planId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "fees.manage")) return <Denied title={t("fees.bill.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  let plan: Awaited<ReturnType<typeof getPlan>>;
  try {
    plan = await getPlan(ctx, planId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const back = { href: `/w/${slug}/finance/plans/${planId}`, label: plan.name };
  if (plan.status !== "active")
    return (
      <>
        <PageHeader title={t("fees.bill.title")} back={back} />
        <Alert tone="warning">{t("fees.error.planNotActive")}</Alert>
      </>
    );
  const { sections, programs } = await billingGroups(ctx);
  return (
    <>
      <PageHeader title={t("fees.bill.title")} description={`${plan.name} · ${formatMoney(plan.total_minor, plan.currency)}`} back={back} />
      <BillWizard
        slug={slug}
        planId={planId}
        max={MAX_BATCH}
        programId={plan.program_id ?? ""}
        sections={sections.map((s) => ({ value: s.id, label: [s.name, s.period_name, s.campus_name].filter(Boolean).join(" · ") }))}
        programs={programs.map((p) => ({ value: p.id, label: p.name }))}
      />
    </>
  );
}
