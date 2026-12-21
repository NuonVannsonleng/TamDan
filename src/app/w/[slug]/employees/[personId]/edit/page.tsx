import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getEmployee } from "@/server/services/employees";
import { EmployeeForm } from "../../client";
import { employeeFormOptions } from "../../form-data";

export const metadata = { title: "Edit employee" };

export default async function EditEmployeePage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!/^[0-9a-f-]{36}$/i.test(personId)) notFound();
  if (!can(ctx, "employees.view")) notFound();
  const e = await getEmployee(ctx, personId).catch((err) => {
    if (err instanceof AppError && (err.code === "not_found" || err.code === "forbidden")) notFound();
    throw err;
  });
  const back = { href: `/w/${slug}/employees/${personId}`, label: e.display_name };
  if (!can(ctx, "employees.edit")) {
    return (
      <>
        <PageHeader title={t("people.employees.edit")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  const opts = await employeeFormOptions(ctx, "employees.edit", e.campus_ids);
  return (
    <>
      <PageHeader title={t("people.employees.editTitle", { name: e.display_name })} back={back} />
      <Card className="p-4 sm:p-6">
        <EmployeeForm
          slug={slug}
          today={ctx.today}
          {...opts}
          initial={{
            personId: e.person_id,
            employeeNumber: e.employee_number,
            displayName: e.display_name,
            localName: e.local_name,
            latinName: e.latin_name,
            email: e.email,
            phone: e.phone,
            jobTitle: e.job_title,
            isEducator: e.is_educator,
            departmentId: e.department_id,
            employmentType: e.employment_type,
            startDate: e.start_date,
            supervisorPersonId: e.supervisor_person_id,
            campusIds: e.campus_ids,
          }}
        />
      </Card>
    </>
  );
}
