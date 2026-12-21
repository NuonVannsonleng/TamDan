import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { listPrograms } from "@/server/services/academics";
import { CycleForm } from "../client";

export const metadata = { title: "New admission cycle" };

export default async function NewCyclePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/admissions`, label: t("admissions.title") };
  if (!moduleEnabled(ctx, "admissions") || !can(ctx, "admissions.manage")) {
    return (
      <>
        <PageHeader title={t("admissions.cycles.new")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("admissions.denied.title")} body={t("admissions.denied.body")} />
        </Card>
      </>
    );
  }
  const [campuses, programs] = await Promise.all([listCampuses(ctx), listPrograms(ctx)]);
  return (
    <>
      <PageHeader title={t("admissions.cycles.new")} description={t("admissions.cycles.newIntro")} back={back} />
      <Card className="p-4 sm:p-6">
        <CycleForm
          slug={slug}
          campuses={campuses.filter((c) => inCampusScope(ctx, "admissions.manage", c.id)).map((c) => ({ value: c.id, label: c.name }))}
          programs={programs.map((p) => ({ value: p.id, label: p.name }))}
        />
      </Card>
    </>
  );
}
