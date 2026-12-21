import Link from "next/link";
import { notFound } from "next/navigation";
import { History, ShieldAlert } from "lucide-react";
import { Alert, Badge, Card, CardHeader, DefList, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { allowedDecisions, getApplication, OVERRIDE_PREFIX, sectionsForCycle, suggestStudentNumber } from "@/server/services/admissions";
import { intlLocale } from "@/lib/i18n";
import { ApplicationStatusBadge, fmtDate, fmtDateTime } from "../../ui";
import { DecisionForm, EnrollForm } from "../../client";

export const metadata = { title: "Application" };

export default async function ApplicationPage({ params }: { params: Promise<{ slug: string; applicationId: string }> }) {
  const { slug, applicationId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/admissions`;

  if (!moduleEnabled(ctx, "admissions") || !can(ctx, "admissions.view")) {
    return (
      <>
        <PageHeader title={t("admissions.title")} back={{ href: base, label: t("admissions.title") }} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("admissions.denied.title")} body={t("admissions.denied.body")} />
        </Card>
      </>
    );
  }

  let a: Awaited<ReturnType<typeof getApplication>>;
  try {
    a = await getApplication(ctx, applicationId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const tz = ctx.institution.timezone;
  const canManage = can(ctx, "admissions.manage") && inCampusScope(ctx, "admissions.manage", a.cycle.campus_id);
  const options = canManage ? allowedDecisions(a.status) : [];
  const canEnroll = canManage && a.status === "accepted" && !a.student_person_id;
  const [sections, suggested] = canEnroll ? await Promise.all([sectionsForCycle(ctx, a.cycle.id), suggestStudentNumber(ctx)]) : [[], ""];
  const capacityFull = a.cycle.capacity !== null && a.cycle.placed >= a.cycle.capacity;
  const canSeeStudent = can(ctx, "students.view") && inCampusScope(ctx, "students.view", a.cycle.campus_id);

  return (
    <>
      <PageHeader
        title={`${a.given_name} ${a.family_name}`}
        description={t("admissions.application.forCycle", { cycle: a.cycle.name })}
        back={{ href: `${base}/${a.cycle.id}`, label: a.cycle.name }}
        actions={<ApplicationStatusBadge status={a.status} t={t} />}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title={t("admissions.application.details")} />
            <div className="space-y-4 p-4 sm:p-5">
              <DefList
                items={[
                  [t("admissions.field.givenName"), a.given_name],
                  [t("admissions.field.familyName"), a.family_name],
                  [t("admissions.field.localName"), a.local_name ? <span lang="km">{a.local_name}</span> : null],
                  [t("admissions.field.birthDate"), fmtDate(a.birth_date, locale)],
                  [t("admissions.field.email"), a.email],
                  [t("admissions.field.phone"), a.phone],
                  [t("admissions.field.guardianName"), a.guardian_name],
                  [t("admissions.field.guardianPhone"), a.guardian_phone],
                  [t("admissions.field.previousSchool"), a.previous_school],
                  [t("admissions.application.submitted"), fmtDateTime(a.submitted_at, locale, tz)],
                ]}
              />
              {a.statement && (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{t("admissions.field.statement")}</p>
                  <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">{a.statement}</p>
                </div>
              )}
              <p className="text-xs text-ink-muted">{t("admissions.application.accountNote")}</p>
            </div>
          </Card>

          {a.decided_at && (
            <Card>
              <CardHeader title={t("admissions.application.decision")} />
              <div className="p-4 sm:p-5">
                <DefList
                  items={[
                    [t("admissions.application.decidedBy"), a.decided_by_name],
                    [t("admissions.application.decidedAt"), fmtDateTime(a.decided_at, locale, tz)],
                    [t("admissions.decide.note"), a.decision_note ? <span className="whitespace-pre-line">{a.decision_note}</span> : null],
                  ]}
                />
              </div>
            </Card>
          )}

          {a.status === "enrolled" && (
            <Alert tone="success" title={t("admissions.application.enrolledTitle")}>
              {t("admissions.application.enrolledBody", { number: a.student_number ?? "" })}{" "}
              {canSeeStudent && a.student_person_id && (
                <Link href={`/w/${slug}/students/${a.student_person_id}`} className="font-medium underline">
                  {t("admissions.application.openStudent")}
                </Link>
              )}
            </Alert>
          )}

          {options.length > 0 && (
            <Card>
              <CardHeader title={t("admissions.decide.title")} description={t("admissions.decide.intro")} />
              <div className="p-4 sm:p-5">
                <DecisionForm slug={slug} applicationId={a.id} version={a.version} options={options} capacityFull={capacityFull} />
              </div>
            </Card>
          )}

          {canEnroll && (
            <Card>
              <CardHeader title={t("admissions.enroll.title")} description={t("admissions.enroll.intro")} />
              <div className="p-4 sm:p-5">
                <EnrollForm
                  slug={slug}
                  applicationId={a.id}
                  version={a.version}
                  suggestedNumber={suggested}
                  today={ctx.today}
                  sections={sections.map((s) => ({
                    value: s.id,
                    label: [s.name, s.period_name, s.capacity ? t("admissions.enroll.seats", { enrolled: s.enrolled, capacity: s.capacity }) : null].filter(Boolean).join(" · "),
                  }))}
                  canInvite={can(ctx, "invitations.manage")}
                  accountEmail={a.account_email}
                />
              </div>
            </Card>
          )}
        </div>

        <Card className="self-start">
          <CardHeader title={t("admissions.application.history")} />
          {a.events.length === 0 ? (
            <EmptyState icon={History} title={t("admissions.application.noHistory")} />
          ) : (
            <ol className="divide-y divide-line">
              {a.events.map((e) => {
                const override = e.note?.startsWith(OVERRIDE_PREFIX) ?? false;
                const note = override ? e.note!.slice(OVERRIDE_PREFIX.length) : e.note;
                return (
                  <li key={e.id} className="px-4 py-3 text-sm sm:px-5">
                    <p className="flex flex-wrap items-center gap-1.5">
                      {e.from_status && (
                        <>
                          <span className="text-ink-muted">{t(`admissions.status.${e.from_status}`)}</span>
                          <span aria-hidden className="text-ink-muted">
                            →
                          </span>
                          <span className="sr-only">{t("admissions.application.to")}</span>
                        </>
                      )}
                      <span className="font-medium text-ink">{t(`admissions.status.${e.to_status}`)}</span>
                      {override && <Badge tone="warn">{t("admissions.application.capacityOverride")}</Badge>}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {fmtDateTime(e.created_at, locale, tz)}
                      {e.by_name ? ` · ${e.by_name}` : ""}
                    </p>
                    {note && <p className="mt-1 whitespace-pre-line break-words text-ink">{note}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}
