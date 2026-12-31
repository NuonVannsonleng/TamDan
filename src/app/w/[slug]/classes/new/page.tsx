import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { Lock } from "lucide-react";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { SectionForm } from "../section-form";
import { sectionFormProps } from "../form-data";
import { labeler, listName } from "../labels";

export const metadata = { title: "New class" };

export default async function NewSectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/classes`, label: listName(ctx.institution, t, "classes") };
  if (!can(ctx, "academics.manage")) {
    return (
      <>
        <PageHeader title={listName(ctx.institution, t, "classes")} back={back} />
        <Card>
          <EmptyState icon={Lock} title={t("academics.noManage")} body={t("academics.noManageBody")} actions={<LinkButton href={back.href} variant="secondary">{back.label}</LinkButton>} />
        </Card>
      </>
    );
  }
  const L = labeler(ctx.institution, t);
  const props = await sectionFormProps(ctx, t, "new");
  return (
    <>
      <PageHeader title={t("academics.classes.new", { section: props.labels.section })} description={t("academics.form.intro", { course: L.label("course"), section: props.labels.section })} back={back} />
      <Card className="p-4 sm:p-5">
        <SectionForm {...props} />
      </Card>
    </>
  );
}
