import { listName } from "@/app/w/[slug]/classes/labels";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { ShieldAlert } from "lucide-react";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { StudentForm } from "../client";

export const metadata = { title: "Add student" };

export default async function NewStudentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const back = { href: `/w/${slug}/students`, label: listName(ctx.institution, t, "students") };
  if (!can(ctx, "students.create")) {
    return (
      <>
        <PageHeader title={t("people.students.add")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "students.create", c.id));
  return (
    <>
      <PageHeader title={t("people.students.add")} description={t("people.students.addIntro")} back={back} />
      <Card className="p-4 sm:p-6">
        <StudentForm slug={slug} campuses={campuses} canSensitive={can(ctx, "students.sensitive")} today={ctx.today} />
      </Card>
    </>
  );
}
