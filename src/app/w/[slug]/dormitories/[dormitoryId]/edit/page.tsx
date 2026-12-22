import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { getDormitory } from "@/server/services/dormitories";
import { missing } from "../../../transport/routes/form-page";
import { DormitoriesOff } from "../../parts";
import { DormitoryForm } from "../../setup-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.dormitory.edit") };
}

export default async function EditDormitoryPage({ params }: { params: Promise<{ slug: string; dormitoryId: string }> }) {
  const { slug, dormitoryId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const title = t("dormitories.dormitory.edit");
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={title} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const { dormitory: d } = await getDormitory(ctx, dormitoryId).catch(missing);
  if (d.archived) notFound();
  return (
    <>
      <PageHeader title={title} back={{ href: `/w/${slug}/dormitories/${d.id}`, label: d.name }} />
      <Card className="max-w-2xl p-4 sm:p-5">
        <DormitoryForm slug={slug} campuses={[]} dormitory={{ id: d.id, name: d.name, campusId: d.campus_id, rules: d.rules_note ?? "" }} />
      </Card>
    </>
  );
}
