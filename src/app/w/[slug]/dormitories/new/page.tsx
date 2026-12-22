import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { DormitoriesOff } from "../parts";
import { DormitoryForm } from "../setup-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.dormitory.new") };
}

export default async function NewDormitoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const title = t("dormitories.dormitory.new");
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={title} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "dormitory.manage", c.id));
  return (
    <>
      <PageHeader title={title} back={{ href: `/w/${slug}/dormitories`, label: t("dormitories.title") }} />
      <Card className="max-w-2xl p-4 sm:p-5">
        <DormitoryForm slug={slug} campuses={campuses.map((c) => ({ id: c.id, name: c.name }))} />
      </Card>
    </>
  );
}
