import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope } from "@/server/access/context";
import { getStudent } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import { AppError } from "@/server/errors";
import { StudentForm } from "../../client";

export const metadata = { title: "Edit student" };

export default async function EditStudentPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!/^[0-9a-f-]{36}$/i.test(personId)) notFound();
  const s = await getStudent(ctx, personId).catch((e) => {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  });
  const back = { href: `/w/${slug}/students/${personId}`, label: s.display_name };
  if (s.access !== "full" || !can(ctx, "students.edit") || !inCampusScope(ctx, "students.edit", s.campus_id)) {
    return (
      <>
        <PageHeader title={t("people.students.edit")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "students.edit", c.id) || c.id === s.campus_id);
  return (
    <>
      <PageHeader title={t("people.students.editTitle", { name: s.display_name })} back={back} />
      <Card className="p-4 sm:p-6">
        <StudentForm
          slug={slug}
          campuses={campuses}
          canSensitive={can(ctx, "students.sensitive")}
          today={ctx.today}
          initial={{
            personId: s.person_id,
            studentNumber: s.student_number,
            displayName: s.display_name,
            localName: s.local_name,
            latinName: s.latin_name,
            email: s.email,
            phone: s.phone,
            birthDate: s.birth_date,
            campusId: s.campus_id,
            enrollmentDate: s.enrollment_date,
            emergencyContactName: s.emergency_contact_name,
            emergencyContactPhone: s.emergency_contact_phone,
          }}
        />
      </Card>
    </>
  );
}
