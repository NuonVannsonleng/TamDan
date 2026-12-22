import { notFound } from "next/navigation";
import { CalendarOff } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { leaveEmployees, listLeaveTypes } from "@/server/services/leave";
import { LeaveModuleOff } from "../../parts";
import { LeaveRequestForm } from "../../request-form";

export async function generateMetadata() {
  return { title: (await getT())("leave.record.title") };
}

/** HR records leave for an employee, past dates included. */
export default async function RecordLeavePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.record.title")} t={t} />;
  if (!can(ctx, "leave.manage")) notFound();
  const [employees, types] = await Promise.all([leaveEmployees(ctx), listLeaveTypes(ctx)]);
  return (
    <>
      <PageHeader back={{ href: `/w/${slug}/leave/requests`, label: t("leave.record.back") }} title={t("leave.record.title")} description={t("leave.record.intro")} />
      <Card className="max-w-2xl">
        {types.length === 0 ? (
          <EmptyState icon={CalendarOff} title={t("leave.settings.empty")} body={t("leave.settings.emptyBody")} actions={<LinkButton href={`/w/${slug}/leave/settings`}>{t("leave.settings.title")}</LinkButton>} />
        ) : (
          <div className="p-4 sm:p-5">
            <LeaveRequestForm slug={slug} today={ctx.today} types={types} employees={employees.map((e) => ({ value: e.person_id, label: `${e.name} · ${e.employee_number}` }))} />
          </div>
        )}
      </Card>
    </>
  );
}
