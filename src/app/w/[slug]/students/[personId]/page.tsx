import { listName } from "@/app/w/[slug]/classes/labels";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightLeft, BookOpen, IdCard, MapPin, Pencil, Search, ShieldCheck, UserPlus, Users } from "lucide-react";
import { Alert, Badge, Card, CardHeader, ClassTile, DefList, EmptyState, LinkButton, Table, Td, Th } from "@/components/ui";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { ProfileCover } from "@/components/person";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import {
  getStudent,
  guardianCandidates,
  listEnrollments,
  listGuardianLinks,
  listProgramEnrollments,
  personHistory,
  type EnrollmentRow,
  type StudentProfile,
} from "@/server/services/students";
import { personAttendance } from "@/server/services/attendance";
import { listPrograms, listSections } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { ageOn } from "@/lib/dates";
import { intlLocale, type TFn } from "@/lib/i18n";
import { canGrantRole } from "@/lib/permissions";
import { InviteForm } from "../../settings/client";
import { AccountBadge, StudentStatusBadge, Tabs, YesNo, fieldCls, fmtDate, fmtDateTime } from "../people-ui";
import { HistoryCard } from "../history-card";
import { AttendanceHistory } from "../attendance-card";
import { EnrollForm, GuardianLinkForm, ReasonFields } from "../client";
import {
  endEnrollmentAction,
  enrollProgramAction,
  revokeGuardianAction,
  setGuardianVisibilityAction,
  setAuthorizationAction,
  setStudentStatusAction,
  transferAction,
} from "../actions";

export const metadata = { title: "Student" };

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function StudentProfilePage({ params, searchParams }: { params: Promise<{ slug: string; personId: string }>; searchParams: Promise<SP> }) {
  const { slug, personId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!/^[0-9a-f-]{36}$/i.test(personId)) notFound();
  const s = await getStudent(ctx, personId).catch((e) => {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  });
  const base = `/w/${slug}/students/${personId}`;
  const full = s.access === "full";
  const guardianScope = ctx.guardianOf.find((g) => g.studentPersonId === personId);
  const tabs = [
    { key: "overview", label: t("people.tabs.overview") },
    ...(s.access !== "guardian" ? [{ key: "enrollment", label: t("people.tabs.enrollment") }] : []),
    ...(moduleEnabled(ctx, "attendance") && (s.access !== "guardian" || guardianScope?.canViewAttendance)
      ? [{ key: "attendance", label: t("people.tabs.attendance") }]
      : []),
    ...(full || s.access === "self" ? [{ key: "contacts", label: t("people.tabs.contacts") }] : []),
  ].map((tb) => ({ ...tb, href: tb.key === "overview" ? base : `${base}?tab=${tb.key}` }));
  const tab = tabs.some((x) => x.key === first(sp.tab)) ? first(sp.tab) : "overview";
  const canEdit = full && can(ctx, "students.edit") && inCampusScope(ctx, "students.edit", s.campus_id);

  return (
    <>
      <ProfileCover
        kind="student"
        id={s.person_id}
        name={s.display_name}
        localName={s.local_name}
        facts={
          <>
            <span className="inline-flex items-center gap-1.5">
              <IdCard aria-hidden className="h-4 w-4" />
              <span className="sr-only">{t("people.field.studentNumber")}</span>
              {s.student_number}
            </span>
            {s.campus_name && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin aria-hidden className="h-4 w-4" />
                <span className="sr-only">{t("people.field.campus")}</span>
                {s.campus_name}
              </span>
            )}
          </>
        }
        badges={s.status !== "active" && <StudentStatusBadge status={s.status} t={t} />}
        back={
          can(ctx, "students.view")
            ? { href: `/w/${slug}/students`, label: listName(ctx.institution, t, "students") }
            : s.access === "limited" && can(ctx, "academics.view")
              ? { href: `/w/${slug}/classes`, label: listName(ctx.institution, t, "classes") }
              : undefined
        }
        actions={
          <>
            {full && moduleEnabled(ctx, "progression") && can(ctx, "progression.manage") && inCampusScope(ctx, "progression.manage", s.campus_id) && (
              <LinkButton href={`/w/${slug}/progression/transcripts/${personId}`} variant="secondary">
                {t("progression.transcript.title")}
              </LinkButton>
            )}
            {can(ctx, "ownership.manage") && (
              <LinkButton href={`/w/${slug}/personal-data/${personId}`} variant="secondary">
                {t("privacy.link")}
              </LinkButton>
            )}
            {canEdit && (
              <LinkButton href={`${base}/edit`} variant="secondary">
                <Pencil aria-hidden className="h-4 w-4" />
                {t("common.edit")}
              </LinkButton>
            )}
          </>
        }
      />
      <Tabs tabs={tabs} current={tab} label={t("people.tabs.label")} />
      {tab === "overview" && <OverviewTab slug={slug} s={s} t={t} locale={locale} />}
      {tab === "enrollment" && <EnrollmentTab slug={slug} s={s} t={t} locale={locale} />}
      {tab === "attendance" && <AttendanceTab personId={personId} t={t} locale={locale} slug={slug} />}
      {tab === "contacts" && <ContactsTab slug={slug} s={s} t={t} locale={locale} gq={first(sp.gq).slice(0, 80)} />}
    </>
  );
}

type TabProps = { slug: string; s: StudentProfile; t: TFn; locale: string };

async function OverviewTab({ slug, s, t, locale }: TabProps) {
  const ctx = await getWorkspace(slug);
  const full = s.access === "full";
  const [enrollments, history, campuses] = await Promise.all([
    s.access !== "guardian" ? listEnrollments(ctx, s.person_id) : Promise.resolve([] as EnrollmentRow[]),
    full ? personHistory(ctx, s.person_id) : Promise.resolve([]),
    full && can(ctx, "invitations.manage") && !s.has_account ? listCampuses(ctx) : Promise.resolve([]),
  ]);
  const current = enrollments.filter((e) => e.start_date <= ctx.today && (e.end_date === null || e.end_date >= ctx.today));
  const canArchive = full && can(ctx, "students.archive") && inCampusScope(ctx, "students.archive", s.campus_id);
  const sectionNames = new Map(enrollments.map((e) => [e.section_id, e.section_name]));
  const items: [string, ReactNode][] = [
    [t("people.field.latinName"), s.latin_name],
    [t("people.field.enrollmentDate"), fmtDate(s.enrollment_date, locale)],
    [t("people.field.account"), <AccountBadge key="acc" status={s.has_account ? "active" : "none"} t={t} />],
  ];
  if (s.access !== "limited" && s.access !== "guardian") items.push([t("people.field.email"), s.email], [t("people.field.phone"), s.phone]);
  if (s.birth_date) items.push([t("people.field.birthDate"), fmtDate(s.birth_date, locale)]);
  const grantStudent = canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, "student", null);

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader
            title={t("people.enrollment.current")}
            actions={
              s.access !== "guardian" ? (
                <Link href={`/w/${slug}/students/${s.person_id}?tab=enrollment`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
                  {t("people.enrollment.manage")}
                </Link>
              ) : undefined
            }
          />
          {current.length === 0 ? (
            <EmptyState icon={BookOpen} title={t("people.enrollment.noneCurrent")} />
          ) : (
            <ul className="divide-y divide-line">
              {current.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <ClassTile name={e.section_name} />
                  <div className="min-w-0">
                    <p className="font-medium">{e.course_name ?? e.section_name}</p>
                    <p className="text-sm text-ink-muted">{t("people.enrollment.since", { date: fmtDate(e.start_date, locale) })}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title={t("people.students.details")} />
          <div className="p-4 sm:p-5">
            <DefList items={items.filter(([, v]) => v)} />
            {!s.has_account && <p className="mt-4 text-sm text-ink-muted">{t("people.students.noAccountNote")}</p>}
          </div>
        </Card>
        {full && <HistoryCard history={history} sectionNames={sectionNames} t={t} locale={locale} tz={ctx.institution.timezone} />}
      </div>
      <div className="space-y-5">
        {canArchive && <StatusCard slug={slug} s={s} t={t} today={ctx.today} />}
        {full && can(ctx, "invitations.manage") && grantStudent && !s.has_account && s.status === "active" && (
          <Card>
            <CardHeader title={t("people.students.inviteTitle")} description={t("people.students.inviteBody")} />
            <details className="p-4 sm:p-5">
              <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-brand-700">
                <UserPlus aria-hidden className="h-4 w-4" />
                {t("people.students.inviteAction")}
              </summary>
              <div className="mt-3">
                <InviteForm slug={slug} roles={["student"]} campuses={campuses} defaultRole="student" personId={s.person_id} defaultEmail={s.email ?? ""} />
              </div>
            </details>
          </Card>
        )}
      </div>
    </div>
  );
}

function StatusCard({ slug, s, t, today }: { slug: string; s: StudentProfile; t: TFn; today: string }) {
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="personId" value={s.person_id} />
    </>
  );
  return (
    <Card>
      <CardHeader title={t("people.statusActions.title")} description={t("people.statusActions.intro")} />
      <div className="space-y-4 p-4 sm:p-5">
        {s.status === "active" && (
          <>
            <details className="rounded-xl border border-line px-3 open:pb-3">
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">{t("people.statusActions.withdraw")}</summary>
              <ActionForm action={setStudentStatusAction} confirm={t("people.statusActions.withdrawConfirm")} successMessage={t("people.statusActions.done")} className="mt-2 space-y-3">
                {hidden}
                <input type="hidden" name="status" value="withdrawn" />
                <p className="text-sm text-ink-muted">{t("people.statusActions.withdrawHint")}</p>
                <ReasonFields dateLabel={t("people.statusActions.effectiveDate")} today={today} />
                <SubmitButton variant="secondary" size="sm">
                  {t("people.statusActions.withdraw")}
                </SubmitButton>
              </ActionForm>
            </details>
            <details className="rounded-xl border border-line px-3 open:pb-3">
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">{t("people.statusActions.graduate")}</summary>
              <ActionForm action={setStudentStatusAction} confirm={t("people.statusActions.graduateConfirm")} successMessage={t("people.statusActions.done")} className="mt-2 space-y-3">
                {hidden}
                <input type="hidden" name="status" value="graduated" />
                <p className="text-sm text-ink-muted">{t("people.statusActions.graduateHint")}</p>
                <ReasonFields dateLabel={t("people.statusActions.effectiveDate")} today={today} />
                <SubmitButton variant="secondary" size="sm">
                  {t("people.statusActions.graduate")}
                </SubmitButton>
              </ActionForm>
            </details>
          </>
        )}
        {s.status !== "archived" && (
          <ActionForm action={setStudentStatusAction} confirm={t("people.statusActions.archiveConfirm")} successMessage={t("people.statusActions.done")} className="space-y-2">
            {hidden}
            <input type="hidden" name="status" value="archived" />
            <p className="text-sm text-ink-muted">{t("people.statusActions.archiveHint")}</p>
            <SubmitButton variant="ghost" size="sm">
              {t("people.statusActions.archive")}
            </SubmitButton>
          </ActionForm>
        )}
        {s.status !== "active" && (
          <ActionForm action={setStudentStatusAction} successMessage={t("people.statusActions.done")} className="space-y-2">
            {hidden}
            <input type="hidden" name="status" value="active" />
            <p className="text-sm text-ink-muted">{t("people.statusActions.restoreHint")}</p>
            <SubmitButton variant="secondary" size="sm">
              {t("people.statusActions.restore")}
            </SubmitButton>
          </ActionForm>
        )}
      </div>
    </Card>
  );
}

async function EnrollmentTab({ slug, s, t, locale }: TabProps) {
  const ctx = await getWorkspace(slug);
  const canEnroll = s.access === "full" && can(ctx, "students.enroll") && inCampusScope(ctx, "students.enroll", s.campus_id);
  const [enrollments, programEnrollments, sections, programs] = await Promise.all([
    listEnrollments(ctx, s.person_id),
    listProgramEnrollments(ctx, s.person_id),
    canEnroll && can(ctx, "academics.view") ? listSections(ctx) : Promise.resolve([]),
    canEnroll ? listPrograms(ctx) : Promise.resolve([]),
  ]);
  const openSectionIds = new Set(enrollments.filter((e) => e.end_date === null).map((e) => e.section_id));
  const sectionOptions = sections
    .filter((x) => inCampusScope(ctx, "students.enroll", x.campus_id))
    .map((x) => ({
      id: x.id,
      label: `${x.course_code ? `${x.course_code} · ` : ""}${x.name}${x.period_name ? ` (${x.period_name})` : ""} — ${
        x.capacity ? t("people.enrollment.seats", { enrolled: x.enrolled, capacity: x.capacity }) : t("people.enrollment.enrolledCount", { enrolled: x.enrolled })
      }`,
    }));
  const enrollable = sectionOptions.filter((o) => !openSectionIds.has(o.id));
  const active = s.status === "active";
  const phase = (e: EnrollmentRow) => (e.start_date > ctx.today ? "upcoming" : e.end_date !== null && e.end_date < ctx.today ? "ended" : "current");
  const phaseTone = { current: "ok", upcoming: "brand", ended: "neutral" } as const;

  return (
    <div className="space-y-5">
      {canEnroll && !active && <Alert tone="warning">{t("people.enrollment.inactiveNote")}</Alert>}
      {canEnroll && active && (
        <Card>
          <CardHeader title={t("people.enrollment.enrollTitle")} description={t("people.enrollment.enrollIntro")} />
          <div className="p-4 sm:p-5">
            {enrollable.length ? (
              <EnrollForm slug={slug} personId={s.person_id} sections={enrollable} today={ctx.today} />
            ) : (
              <p className="text-sm text-ink-muted">{t("people.enrollment.noSections")}</p>
            )}
          </div>
        </Card>
      )}
      <Card>
        <CardHeader title={t("people.enrollment.sectionsTitle")} description={t("people.enrollment.historyIntro")} />
        {enrollments.length === 0 ? (
          <EmptyState icon={BookOpen} title={t("people.enrollment.none")} body={canEnroll && active ? t("people.enrollment.noneBody") : undefined} />
        ) : (
          <ul className="divide-y divide-line">
            {enrollments.map((e) => {
              const ph = phase(e);
              const others = sectionOptions.filter((o) => o.id !== e.section_id && !openSectionIds.has(o.id));
              return (
                <li key={e.id} className="space-y-2 px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {can(ctx, "academics.view") ? (
                          <Link href={`/w/${slug}/classes/${e.section_id}`} className="text-brand-800 hover:underline">
                            {e.course_name ? `${e.course_name} · ${e.section_name}` : e.section_name}
                          </Link>
                        ) : e.course_name ? (
                          `${e.course_name} · ${e.section_name}`
                        ) : (
                          e.section_name
                        )}
                      </p>
                      <p className="text-sm text-ink-muted">
                        {e.period_name && `${e.period_name} · `}
                        {e.end_date
                          ? t("people.enrollment.range", { from: fmtDate(e.start_date, locale), to: fmtDate(e.end_date, locale) })
                          : t("people.enrollment.since", { date: fmtDate(e.start_date, locale) })}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {t("people.enrollment.recordedBy", { name: e.created_by_name ?? t("people.history.system"), date: fmtDateTime(e.created_at, locale, ctx.institution.timezone) })}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Badge tone={phaseTone[ph]}>{t(`people.enrollment.phase.${ph}`)}</Badge>
                      {e.status !== "active" && (
                        <Badge tone="neutral" icon={e.status === "transferred" ? ArrowRightLeft : undefined}>
                          {t(`people.enrollment.status.${e.status}`)}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {canEnroll && e.end_date === null && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      {others.length > 0 && (
                        <details className="rounded-lg border border-line p-3 sm:min-w-80 sm:flex-1">
                          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">{t("people.enrollment.transfer")}</summary>
                          <ActionForm action={transferAction} successMessage={t("people.enrollment.transferred")} className="mt-2 space-y-3">
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="enrollmentId" value={e.id} />
                            <Alert tone="info">{t("people.enrollment.transferExplain")}</Alert>
                            <SelectField name="toSectionId" label={t("people.enrollment.toSection")} required placeholder={t("people.enrollment.chooseSection")} options={others.map((o) => ({ value: o.id, label: o.label }))} />
                            <TextField name="effectiveDate" type="date" label={t("people.enrollment.effectiveDate")} hint={t("people.enrollment.effectiveHint")} required defaultValue={ctx.today > e.start_date ? ctx.today : ""} />
                            <TextareaField name="reason" label={t("people.common.reason")} rows={2} />
                            <SubmitButton size="sm">{t("people.enrollment.transfer")}</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                      <details className="rounded-lg border border-line p-3 sm:min-w-80 sm:flex-1">
                        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">{t("people.enrollment.end")}</summary>
                        <ActionForm action={endEnrollmentAction} confirm={t("people.enrollment.endConfirm")} successMessage={t("people.enrollment.ended")} className="mt-2 space-y-3">
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="enrollmentId" value={e.id} />
                          <p className="text-sm text-ink-muted">{t("people.enrollment.endHint")}</p>
                          <TextField name="endDate" type="date" label={t("people.enrollment.lastDay")} required defaultValue={ctx.today} />
                          <TextareaField name="reason" label={t("people.common.reason")} rows={2} />
                          <SubmitButton variant="secondary" size="sm">
                            {t("people.enrollment.end")}
                          </SubmitButton>
                        </ActionForm>
                      </details>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {s.access !== "limited" && (
        <Card>
          <CardHeader title={t("people.enrollment.programsTitle")} />
          {programEnrollments.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("people.enrollment.noPrograms")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {programEnrollments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <span>
                    <span className="font-medium">{p.program_name}</span>
                    <span className="block text-sm text-ink-muted">
                      {p.end_date
                        ? t("people.enrollment.range", { from: fmtDate(p.start_date, locale), to: fmtDate(p.end_date, locale) })
                        : t("people.enrollment.since", { date: fmtDate(p.start_date, locale) })}
                    </span>
                  </span>
                  <Badge tone={p.end_date ? "neutral" : "ok"}>{t(`people.enrollment.programStatus.${p.status}`)}</Badge>
                </li>
              ))}
            </ul>
          )}
          {canEnroll && active && programs.length > 0 && (
            <div className="border-t border-line p-4 sm:p-5">
              <ActionForm action={enrollProgramAction} successMessage={t("people.enrollment.programEnrolled")} resetOnSuccess className="space-y-3">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="personId" value={s.person_id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectField name="programId" label={t("people.field.program")} required placeholder={t("people.enrollment.chooseProgram")} options={programs.map((p) => ({ value: p.id, label: p.name }))} />
                  <TextField name="startDate" type="date" label={t("people.enrollment.startDate")} required defaultValue={ctx.today} />
                </div>
                <SubmitButton size="sm" variant="secondary">
                  {t("people.enrollment.enrollProgram")}
                </SubmitButton>
              </ActionForm>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

async function AttendanceTab({ slug, personId, t, locale }: { slug: string; personId: string; t: TFn; locale: string }) {
  const ctx = await getWorkspace(slug);
  const data = await personAttendance(ctx, personId).catch((e) => {
    if (e instanceof AppError) return null;
    throw e;
  });
  if (!data) {
    return (
      <Card>
        <EmptyState icon={ShieldCheck} title={t("people.denied.title")} body={t("people.attendance.denied")} />
      </Card>
    );
  }
  return <AttendanceHistory rows={data.rows} summary={data.summary} t={t} locale={locale} />;
}

async function ContactsTab({ slug, s, t, locale, gq }: TabProps & { gq: string }) {
  const ctx = await getWorkspace(slug);
  const manage = s.access === "full" && can(ctx, "guardians.manage") && inCampusScope(ctx, "guardians.manage", s.campus_id);
  const canInvite = can(ctx, "invitations.manage") && canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, "guardian", null);
  const [links, candidates, campuses] = await Promise.all([
    listGuardianLinks(ctx, s.person_id),
    manage && gq ? guardianCandidates(ctx, s.person_id, gq) : Promise.resolve([]),
    canInvite ? listCampuses(ctx) : Promise.resolve([]),
  ]);
  const age = ageOn(s.birth_date, ctx.today);
  const isAdult = age !== null && age >= 18;
  const showSensitive = s.access === "self" || can(ctx, "students.sensitive");
  const isSelf = s.access === "self";
  const base = `/w/${slug}/students/${s.person_id}`;

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title={t("people.guardians.title")} description={t("people.guardians.intro")} />
          {links.length === 0 ? (
            <EmptyState icon={Users} title={t("people.guardians.empty")} body={manage ? t("people.guardians.emptyBody") : undefined} />
          ) : (
            <ul className="divide-y divide-line">
              {links.map((l) => {
                const revoked = !!l.revoked_at;
                const expired = !revoked && l.expires_at !== null && new Date(l.expires_at) <= new Date();
                const needsAuth = isAdult && !l.student_authorized_at;
                return (
                  <li key={l.id} className={revoked ? "space-y-2 bg-surface px-4 py-4 opacity-80 sm:px-5" : "space-y-2 px-4 py-4 sm:px-5"}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {l.guardian_name} <span className="text-sm font-normal text-ink-muted">· {relLabel(t, l.relationship)}</span>
                        </p>
                        {(l.guardian_email || l.guardian_phone) && (
                          <p className="break-all text-sm text-ink-muted">{[l.guardian_email, l.guardian_phone].filter(Boolean).join(" · ")}</p>
                        )}
                        <p className="text-xs text-ink-muted">
                          {l.verified_at
                            ? t("people.guardians.verifiedBy", { name: l.verified_by_name ?? t("people.history.system"), date: fmtDateTime(l.verified_at, locale, ctx.institution.timezone) })
                            : t("people.guardians.unverified")}
                        </p>
                        {l.expires_at && !revoked && (
                          <p className="text-xs text-ink-muted">{t("people.guardians.expires", { date: fmtDateTime(l.expires_at, locale, ctx.institution.timezone) })}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {revoked ? (
                          <Badge tone="danger">{t("people.guardians.revoked")}</Badge>
                        ) : expired ? (
                          <Badge tone="warn">{t("people.guardians.expired")}</Badge>
                        ) : needsAuth ? (
                          <Badge tone="warn">{t("people.guardians.awaitingAuth")}</Badge>
                        ) : (
                          <Badge tone="ok" icon={ShieldCheck}>
                            {t("people.guardians.active")}
                          </Badge>
                        )}
                        <AccountBadge status={l.guardian_has_account ? "active" : "none"} t={t} />
                      </div>
                    </div>
                    {!revoked && (
                      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                        <div className="flex items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 sm:block">
                          <dt className="text-ink-muted">{t("people.guardians.viewAttendance")}</dt>
                          <dd>
                            <YesNo value={l.can_view_attendance} t={t} />
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 sm:block">
                          <dt className="text-ink-muted">{t("people.guardians.viewSchedule")}</dt>
                          <dd>
                            <YesNo value={l.can_view_schedule} t={t} />
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 sm:block">
                          <dt className="text-ink-muted">{t("people.guardians.viewAnnouncements")}</dt>
                          <dd>
                            <YesNo value={l.can_view_announcements} t={t} />
                          </dd>
                        </div>
                        {(["results", "fees"] as const).map((field) => {
                          const value = field === "results" ? l.can_view_results : l.can_view_fees;
                          const what = t(field === "results" ? "people.guardians.viewResults" : "people.guardians.viewFees");
                          return (
                            <div key={field} className="flex items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 sm:block">
                              <dt className="text-ink-muted">{what}</dt>
                              <dd className="flex flex-wrap items-center gap-2">
                                <YesNo value={value} t={t} />
                                {manage && (
                                  <ActionButton
                                    action={setGuardianVisibilityAction}
                                    hidden={{ slug, linkId: l.id, field, allowed: value ? "0" : "1" }}
                                    variant="ghost"
                                    successMessage={t("people.guardians.visibilityUpdated")}
                                  >
                                    <span aria-hidden>{t(value ? "people.guardians.stop" : "people.guardians.allow")}</span>
                                    <span className="sr-only">{t(value ? "people.guardians.stopLabel" : "people.guardians.allowLabel", { what })}</span>
                                  </ActionButton>
                                )}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    )}
                    {!revoked && (
                      <p className="text-xs text-ink-muted">
                        {l.student_authorized_at
                          ? t("people.guardians.authorizedOn", { date: fmtDateTime(l.student_authorized_at, locale, ctx.institution.timezone) })
                          : isAdult
                            ? t("people.guardians.adultNoAuth")
                            : t("people.guardians.notAuthorizedMinor")}
                      </p>
                    )}
                    {!revoked && (manage || isSelf) && (
                      <div className="flex flex-wrap gap-2">
                        <ActionButton
                          action={setAuthorizationAction}
                          hidden={{ slug, linkId: l.id, authorized: l.student_authorized_at ? "0" : "1" }}
                          successMessage={t("people.guardians.authUpdated")}
                          confirm={l.student_authorized_at ? t("people.guardians.withdrawAuthConfirm") : undefined}
                        >
                          {l.student_authorized_at ? t("people.guardians.withdrawAuth") : isSelf ? t("people.guardians.authorizeSelf") : t("people.guardians.recordAuth")}
                        </ActionButton>
                        {manage && (
                          <ActionButton always action={revokeGuardianAction} hidden={{ slug, linkId: l.id }} variant="ghost" confirm={t("people.guardians.revokeConfirm")} successMessage={t("people.guardians.revokedDone")}>
                            {t("people.guardians.revoke")}
                          </ActionButton>
                        )}
                      </div>
                    )}
                    {!revoked && manage && canInvite && !l.guardian_has_account && (
                      <details className="rounded-lg border border-line p-3">
                        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-brand-700">
                          <UserPlus aria-hidden className="h-4 w-4" />
                          {t("people.guardians.invite")}
                        </summary>
                        <p className="my-2 text-sm text-ink-muted">{t("people.guardians.inviteNote")}</p>
                        <InviteForm slug={slug} roles={["guardian"]} campuses={campuses} defaultRole="guardian" personId={l.guardian_person_id} defaultEmail={l.guardian_email ?? ""} />
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {manage && (
          <Card>
            <CardHeader title={t("people.guardians.addTitle")} description={t("people.guardians.addIntro")} />
            <div className="space-y-4 p-4 sm:p-5">
              <form method="get" action={base} className="flex flex-col gap-2 sm:flex-row sm:items-end" role="search">
                <input type="hidden" name="tab" value="contacts" />
                <div className="flex-1">
                  <label htmlFor="gq" className="mb-1 block text-sm font-medium text-ink">
                    {t("people.guardians.findExisting")}
                  </label>
                  <input id="gq" name="gq" type="search" defaultValue={gq} className={fieldCls} aria-describedby="gq-hint" />
                  <p id="gq-hint" className="mt-1 text-xs text-ink-muted">
                    {t("people.guardians.findHint")}
                  </p>
                </div>
                <button type="submit" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line bg-card px-4 text-sm font-medium hover:bg-surface-2 sm:mb-5">
                  <Search aria-hidden className="h-4 w-4" />
                  {t("common.search")}
                </button>
              </form>
              {gq && candidates.length === 0 && <p className="text-sm text-ink-muted">{t("people.guardians.noCandidates")}</p>}
              <GuardianLinkForm
                slug={slug}
                studentPersonId={s.person_id}
                isAdult={isAdult}
                ageKnown={age !== null}
                candidates={candidates.map((c) => ({
                  id: c.person_id,
                  label: [c.display_name, c.local_name, c.employee_number ? t("people.guardians.candEmployee", { id: c.employee_number }) : null, c.student_number ? t("people.guardians.candStudent", { id: c.student_number }) : null, c.is_guardian ? t("people.guardians.candGuardian") : null]
                    .filter(Boolean)
                    .join(" · "),
                }))}
              />
            </div>
          </Card>
        )}
      </div>
      <div className="space-y-5">
        <Card>
          <CardHeader title={t("people.contacts.title")} />
          <div className="p-4 sm:p-5">
            <DefList
              items={[
                [t("people.field.email"), s.email ? <span className="break-all">{s.email}</span> : null],
                [t("people.field.phone"), s.phone],
              ]}
            />
          </div>
        </Card>
        {showSensitive && (
          <Card>
            <CardHeader title={t("people.contacts.emergency")} description={t("people.contacts.emergencyHint")} />
            <div className="p-4 sm:p-5">
              <DefList
                items={[
                  [t("people.field.emergencyContactName"), s.emergency_contact_name],
                  [t("people.field.emergencyContactPhone"), s.emergency_contact_phone],
                ]}
              />
            </div>
          </Card>
        )}
        <Alert tone="info" title={t("people.guardians.policyTitle")}>
          {t("people.guardians.policy")}
        </Alert>
      </div>
    </div>
  );
}

function relLabel(t: TFn, rel: string) {
  const k = `people.guardians.rel.${rel}`;
  const v = t(k);
  return v === k ? rel : v;
}

