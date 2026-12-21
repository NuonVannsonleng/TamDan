import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { IMPORT_FIELDS } from "@/server/services/imports";
import { ImportWizard } from "../../students/import/wizard";

export const metadata = { title: "Import employees" };

export default async function ImportEmployeesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/employees`, label: t("people.employees.title") };
  if (!can(ctx, "employees.import")) {
    return (
      <>
        <PageHeader title={t("people.import.employeesTitle")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title={t("people.import.employeesTitle")} description={t("people.import.employeesIntro")} back={back} />
      <ImportWizard slug={slug} kind="employees" fields={IMPORT_FIELDS.employees.map((f) => ({ key: f.key, required: f.required }))} directoryHref={`/w/${slug}/employees`} />
    </>
  );
}
