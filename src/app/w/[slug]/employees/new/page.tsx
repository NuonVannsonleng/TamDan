import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { EmployeeForm } from "../client";
import { employeeFormOptions } from "../form-data";

export const metadata = { title: "Add employee" };

export default async function NewEmployeePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/employees`, label: t("people.employees.title") };
  if (!can(ctx, "employees.create")) {
    return (
      <>
        <PageHeader title={t("people.employees.add")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  const opts = await employeeFormOptions(ctx, "employees.create");
  return (
    <>
      <PageHeader title={t("people.employees.add")} description={t("people.employees.addIntro")} back={back} />
      <Card className="p-4 sm:p-6">
        <EmployeeForm slug={slug} today={ctx.today} {...opts} />
      </Card>
    </>
  );
}
