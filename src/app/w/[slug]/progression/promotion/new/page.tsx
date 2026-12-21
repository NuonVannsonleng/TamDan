// New promotion run: source section (homeroom or cohort), effective date, target period and the
// default sections for promoted and repeating learners. Decisions are reviewed on the next page.
import { notFound } from "next/navigation";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listPeriods } from "@/server/services/academics";
import { promotionSections } from "@/server/services/progression";
import { CreateRunForm } from "../../client";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.promotion.new") };
}

export default async function NewPromotionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "progression") || !can(ctx, "progression.manage")) notFound();
  const [sections, periods] = await Promise.all([promotionSections(ctx), listPeriods(ctx)]);
  const sectionOpts = sections.map((s) => ({
    value: s.id,
    label: [s.name, s.period_name, s.program_name, t("progression.promotion.activeN", { n: s.active })].filter(Boolean).join(" · "),
  }));
  const periodOpts = periods.map((p) => ({ value: p.id, label: p.parent_id ? `— ${p.name}` : p.name }));
  return (
    <>
      <PageHeader title={t("progression.promotion.new")} description={t("progression.promotion.newIntro")} back={{ href: `/w/${slug}/progression/promotion`, label: t("progression.promotion.title") }} />
      <Card>
        <CardHeader title={t("progression.promotion.setup")} />
        <CreateRunForm slug={slug} sections={sectionOpts} periods={periodOpts} today={ctx.today} />
      </Card>
    </>
  );
}
