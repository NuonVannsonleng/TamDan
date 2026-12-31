import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, Briefcase, CalendarDays, FileSignature, GraduationCap, IdCard, Lock, LogOut, Pencil, UserPlus } from "lucide-react";
import { Alert, Badge, Card, CardHeader, ClassTile, DefList, EmptyState, LinkButton, type BadgeTone } from "@/components/ui";
import { ActionForm, SubmitButton, TextField, TextareaField } from "@/components/form";
import { ProfileCover } from "@/components/person";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { employeeInvitations, getEmployee } from "@/server/services/employees";
import { personHistory } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import { ROLES, canGrantRole } from "@/lib/permissions";
import { intlLocale } from "@/lib/i18n";
import { InviteForm } from "../../settings/client";
import { AccountBadge, EmployeeStatusBadge, fmtDate, fmtDateTime } from "../../students/people-ui";
import { HistoryCard } from "../../students/history-card";
import { updateHrAction } from "../actions";

export const metadata = { title: "Employee" };

const inviteTone: Record<string, BadgeTone> = { pending: "brand", accepted: "ok", revoked: "danger", expired: "warn" };

export default async function EmployeeProfilePage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const tz = ctx.institution.timezone;
  if (!/^[0-9a-f-]{36}$/i.test(personId)) notFound();
  const isSelf = personId === ctx.personId;
  if (!isSelf && !can(ctx, "employees.view")) notFound();
  const e = await getEmployee(ctx, personId).catch((err) => {
    if (err instanceof AppError && (err.code === "not_found" || err.code === "forbidden")) notFound();
    throw err;
  });
  const canInvite = can(ctx, "invitations.manage") && !e.has_account && e.status === "active";
  const [invites, history, campuses] = await Promise.all([
    employeeInvitations(ctx, personId),
    can(ctx, "employees.view") ? personHistory(ctx, personId).catch(() => []) : Promise.resolve([]),
    listCampuses(ctx),
  ]);
  const accountStatus = e.has_account ? "active" : invites.some((i) => i.status === "pending") ? "invited" : "none";
  const campusNames = campuses.filter((c) => e.campus_ids.includes(c.id)).map((c) => c.name);
  const base = `/w/${slug}/employees/${personId}`;
  const current = e.assignments.filter((a) => a.end_date === null || a.end_date >= ctx.today);
  const past = e.assignments.filter((a) => a.end_date !== null && a.end_date < ctx.today);
  const myGrants = { roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) };
  const grantable = ROLES.filter((r) => !["student", "guardian", "owner"].includes(r) && canGrantRole(myGrants, r, null));
  const showAcademicLinks = can(ctx, "academics.view");

  const items: [string, ReactNode][] = [
    [t("people.field.latinName"), e.latin_name],
    [t("people.field.department"), e.department_name],
    [t("people.field.employmentType"), t(`people.employmentType.${e.employment_type}`)],
    [t("people.field.campuses"), campusNames.join(", ")],
    [t("people.field.startDate"), fmtDate(e.start_date, locale)],
    [t("people.field.endDate"), e.end_date ? fmtDate(e.end_date, locale) : null],
    [
      t("people.field.supervisor"),
      e.supervisor_person_id && e.supervisor_name ? (
        can(ctx, "employees.view") ? (
          <Link key="sup" href={`/w/${slug}/employees/${e.supervisor_person_id}`} className="text-brand-800 hover:underline">
            {e.supervisor_name}
          </Link>
        ) : (
          e.supervisor_name
        )
      ) : null,
    ],
    [t("people.field.email"), e.email ? <span className="break-all">{e.email}</span> : null],
    [t("people.field.phone"), e.phone],
  ];

  return (
    <>
      <ProfileCover
        kind="employee"
        id={personId}
        name={e.display_name}
        localName={e.local_name}
        facts={
          <>
            <span className="inline-flex items-center gap-1.5">
              <Briefcase aria-hidden className="h-4 w-4" />
              <span className="sr-only">{t("people.field.jobTitle")}</span>
              {e.job_title}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <IdCard aria-hidden className="h-4 w-4" />
              <span className="sr-only">{t("people.field.employeeNumber")}</span>
              {e.employee_number}
            </span>
          </>
        }
        badges={
          <>
            {e.status !== "active" && <EmployeeStatusBadge status={e.status} t={t} />}
            {e.is_educator && (
              <Badge tone="brand" icon={GraduationCap}>
                {t("people.employees.educator")}
              </Badge>
            )}
          </>
        }
        back={can(ctx, "employees.view") ? { href: `/w/${slug}/employees`, label: t("people.employees.title") } : undefined}
        actions={
          <>
            {can(ctx, "ownership.manage") && (
              <LinkButton href={`/w/${slug}/personal-data/${personId}`} variant="secondary">
                {t("privacy.link")}
              </LinkButton>
            )}
            {moduleEnabled(ctx, "contracts") && can(ctx, "contracts.manage") && (
              <LinkButton href={`/w/${slug}/contracts?person=${personId}`} variant="secondary">
                <FileSignature aria-hidden className="h-4 w-4" />
                {t("workforce.contracts.title")}
              </LinkButton>
            )}
            {moduleEnabled(ctx, "staffAttendance") && can(ctx, "staffAttendance.manage") && (
              <LinkButton href={`/w/${slug}/staff-attendance/${personId}`} variant="secondary">
                <CalendarDays aria-hidden className="h-4 w-4" />
                {t("workforce.attendance.title")}
              </LinkButton>
            )}
            {can(ctx, "employees.edit") && (
              <LinkButton href={`${base}/edit`} variant="secondary">
                <Pencil aria-hidden className="h-4 w-4" />
                {t("common.edit")}
              </LinkButton>
            )}
            {can(ctx, "employees.offboard") && e.status === "active" && !isSelf && (
              <LinkButton href={`${base}/offboard`} variant="ghost">
                <LogOut aria-hidden className="h-4 w-4" />
                {t("people.offboard.action")}
              </LinkButton>
            )}
          </>
        }
      />
      {e.status === "offboarded" && (
        <Alert tone="info" className="mb-5" title={t("people.offboard.offboardedTitle")}>
          {e.end_date ? t("people.offboard.offboardedBody", { date: fmtDate(e.end_date, locale) }) : t("people.offboard.offboardedBodyNoDate")}
        </Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t("people.employees.details")} />
            <div className="p-4 sm:p-5">
              <DefList items={items.filter(([, v]) => v)} />
            </div>
          </Card>
          <Card>
            <CardHeader title={t("people.employees.teaching")} description={t("people.employees.teachingIntro")} />
            {e.assignments.length === 0 ? (
              <EmptyState icon={BookOpen} title={t("people.employees.noTeaching")} body={e.is_educator ? t("people.employees.noTeachingBody") : undefined} />
            ) : (
              <ul className="divide-y divide-line">
                {[...current, ...past].map((a) => {
                  const isPast = a.end_date !== null && a.end_date < ctx.today;
                  return (
                    <li key={a.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                      <ClassTile name={a.section_name} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {showAcademicLinks ? (
                            <Link href={`/w/${slug}/classes/${a.section_id}`} className="text-brand-800 hover:underline">
                              {a.section_name}
                            </Link>
                          ) : (
                            a.section_name
                          )}
                        </p>
                        <p className="text-sm text-ink-muted">
                          {t(`people.employees.assignmentRole.${a.role}`)} ·{" "}
                          {a.end_date
                            ? t("people.enrollment.range", { from: fmtDate(a.start_date, locale), to: fmtDate(a.end_date, locale) })
                            : t("people.enrollment.since", { date: fmtDate(a.start_date, locale) })}
                        </p>
                      </div>
                      {isPast && <Badge>{t("people.enrollment.phase.ended")}</Badge>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          {can(ctx, "employees.view") && (
            <HistoryCard history={history} sectionNames={new Map(e.assignments.map((a) => [a.section_id, a.section_name]))} t={t} locale={locale} tz={tz} />
          )}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title={t("people.employees.accountTitle")} />
            <div className="space-y-3 p-4 sm:p-5">
              <AccountBadge status={accountStatus} t={t} />
              <p className="text-sm text-ink-muted">{e.has_account ? t("people.employees.hasAccountBody") : t("people.employees.noAccessNote")}</p>
              {invites.length > 0 && (
                <ul className="space-y-2 text-sm">
                  {invites.map((i) => (
                    <li key={i.id} className="rounded-md bg-surface px-3 py-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge tone={inviteTone[i.status]}>{t(`invitations.status.${i.status}`)}</Badge>
                        <span>{t(`role.${i.role}`)}</span>
                      </span>
                      <span className="block break-all text-xs text-ink-muted">{i.email}</span>
                      <span className="block text-xs text-ink-muted">
                        {i.status === "pending" ? t("invitations.expires", { date: fmtDateTime(i.expires_at, locale, tz) }) : fmtDateTime(i.created_at, locale, tz)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {canInvite && grantable.length > 0 && (
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-brand-700">
                    <UserPlus aria-hidden className="h-4 w-4" />
                    {t("people.employees.invite")}
                  </summary>
                  <div className="mt-3">
                    <InviteForm
                      slug={slug}
                      roles={grantable}
                      campuses={campuses}
                      defaultRole={e.is_educator && grantable.includes("teacher") ? "teacher" : grantable.includes("staff") ? "staff" : grantable[0]}
                      personId={personId}
                      defaultEmail={e.email ?? ""}
                    />
                  </div>
                </details>
              )}
              {!can(ctx, "invitations.manage") && !e.has_account && <p className="text-xs text-ink-muted">{t("people.employees.askToInvite")}</p>}
            </div>
          </Card>
          {e.hr && (
            <Card>
              <CardHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <Lock aria-hidden className="h-4 w-4" />
                    {t("people.hr.title")}
                  </span>
                }
                description={t("people.hr.intro")}
              />
              <div className="p-4 sm:p-5">
                <ActionForm action={updateHrAction} successMessage={t("people.hr.saved")} className="space-y-3">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="personId" value={personId} />
                  <TextField name="contractReference" label={t("people.hr.contractReference")} defaultValue={e.hr.contract_reference ?? ""} autoComplete="off" />
                  <TextField name="contractEnd" type="date" label={t("people.hr.contractEnd")} defaultValue={e.hr.contract_end ?? ""} />
                  <TextareaField name="privateNotes" label={t("people.hr.privateNotes")} hint={t("people.hr.privateNotesHint")} defaultValue={e.hr.private_notes ?? ""} rows={4} />
                  <SubmitButton size="sm">{t("common.save")}</SubmitButton>
                </ActionForm>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
