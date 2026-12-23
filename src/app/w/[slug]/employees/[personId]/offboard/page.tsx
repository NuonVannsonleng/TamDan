import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextField, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getEmployee, offboardingPreview } from "@/server/services/employees";
import { equipmentHeldByLeaver } from "@/server/services/inventory";
import { openLoansForLeaver } from "@/server/services/library";
import { EMPLOYMENT_ROLES, type Role } from "@/lib/permissions";
import { offboardAction } from "../../actions";

export const metadata = { title: "Offboard employee" };

export default async function OffboardPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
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
  if (!can(ctx, "employees.offboard") || personId === ctx.personId) {
    return (
      <>
        <PageHeader title={t("people.offboard.title", { name: e.display_name })} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={personId === ctx.personId ? t("people.offboard.notSelf") : t("people.denied.body")} />
        </Card>
      </>
    );
  }
  if (e.status !== "active") {
    return (
      <>
        <PageHeader title={t("people.offboard.title", { name: e.display_name })} back={back} />
        <Alert tone="info">{t("people.error.alreadyOffboarded")}</Alert>
      </>
    );
  }
  const preview = await offboardingPreview(ctx, personId);
  const loans = moduleEnabled(ctx, "library") ? await openLoansForLeaver(ctx, personId) : 0;
  const equipment = moduleEnabled(ctx, "inventory") ? await equipmentHeldByLeaver(ctx, personId) : 0;
  const ending = [...new Set(preview.roles.filter((r) => EMPLOYMENT_ROLES.includes(r as Role)))];
  const keeping = [...new Set(preview.roles.filter((r) => !EMPLOYMENT_ROLES.includes(r as Role)))];
  const canClasses = can(ctx, "academics.view");
  return (
    <>
      <PageHeader title={t("people.offboard.title", { name: e.display_name })} description={t("people.offboard.intro")} back={back} />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {(loans > 0 || equipment > 0) && (
            <Alert tone="warning" title={t("inventory.offboard.title")}>
              {loans > 0 && <p>{t("library.offboard.loans", { n: loans })}</p>}
              {equipment > 0 && <p>{t("inventory.offboard.equipment", { n: equipment })}</p>}
              <p>{t("inventory.offboard.body")}</p>
            </Alert>
          )}
          <Card>
            <CardHeader title={t("people.offboard.classesTitle")} description={t("people.offboard.classesIntro")} />
            {preview.classes.length === 0 ? (
              <EmptyState icon={CheckCircle2} title={t("people.offboard.noClasses")} />
            ) : (
              <ul className="divide-y divide-line">
                {preview.classes.map((c) => (
                  <li key={c.assignment_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                    <span className="min-w-0">
                      {canClasses ? (
                        <Link href={`/w/${slug}/classes/${c.section_id}`} className="font-medium text-brand-800 hover:underline">
                          {c.section_name}
                        </Link>
                      ) : (
                        <span className="font-medium">{c.section_name}</span>
                      )}
                      <span className="block text-sm text-ink-muted">
                        {c.other_teachers > 0 ? t("people.offboard.otherTeachers", { count: c.other_teachers }) : t("people.offboard.noOtherTeacher")}
                      </span>
                    </span>
                    {c.other_teachers > 0 ? (
                      <Badge tone="ok" icon={CheckCircle2}>
                        {t("people.offboard.covered")}
                      </Badge>
                    ) : (
                      <Badge tone="warn" icon={AlertTriangle}>
                        {t("people.offboard.needsReassignment")}
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title={t("people.offboard.confirmTitle")} />
            <div className="p-4 sm:p-5">
              <ActionForm
                action={offboardAction}
                confirm={t("people.offboard.confirm", { name: e.display_name })}
                redirectTo={`/w/${slug}/employees/${personId}`}
                className="space-y-4"
              >
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="personId" value={personId} />
                <TextField name="effectiveDate" type="date" label={t("people.offboard.effectiveDate")} hint={t("people.offboard.effectiveHint")} required defaultValue={ctx.today} />
                <TextareaField name="reason" label={t("people.common.reason")} rows={2} />
                <SubmitButton variant="danger">{t("people.offboard.submit")}</SubmitButton>
              </ActionForm>
            </div>
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title={t("people.offboard.whatEnds")} />
            <ul className="list-disc space-y-1 px-8 py-4 text-sm">
              <li>{t("people.offboard.endsAssignments")}</li>
              <li>{t("people.offboard.endsInvitations")}</li>
              {ending.length > 0 ? (
                <li>{t("people.offboard.endsRoles", { roles: ending.map((r) => t(`role.${r}`)).join(", ") })}</li>
              ) : (
                <li>{t("people.offboard.noRoles")}</li>
              )}
            </ul>
          </Card>
          <Card>
            <CardHeader title={t("people.offboard.whatStays")} />
            <ul className="list-disc space-y-1 px-8 py-4 text-sm">
              <li>{t("people.offboard.keepsHistory")}</li>
              <li>{t("people.offboard.keepsOther")}</li>
              {keeping.length > 0 && <li>{t("people.offboard.keepsRoles", { roles: keeping.map((r) => t(`role.${r}`)).join(", ") })}</li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
