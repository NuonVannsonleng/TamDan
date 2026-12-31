import { listName } from "@/app/w/[slug]/classes/labels";
import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { IMPORT_FIELDS } from "@/server/services/imports";
import { ImportWizard } from "./wizard";

export const metadata = { title: "Import students" };

export default async function ImportStudentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/students`, label: listName(ctx.institution, t, "students") };
  if (!can(ctx, "students.import")) {
    return (
      <>
        <PageHeader title={t("people.import.studentsTitle")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title={t("people.import.studentsTitle")} description={t("people.import.studentsIntro")} back={back} />
      <ImportWizard slug={slug} kind="students" fields={IMPORT_FIELDS.students.map((f) => ({ key: f.key, required: f.required }))} directoryHref={`/w/${slug}/students`} />
    </>
  );
}
