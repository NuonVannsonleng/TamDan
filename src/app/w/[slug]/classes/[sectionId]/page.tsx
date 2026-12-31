import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CalendarClock, CheckCircle2, ClipboardCheck, FileText, Printer, Users } from "lucide-react";
import { Avatar, Badge, Card, ClassTile, CardHeader, DefList, EmptyState, LinkButton, PageHeader, buttonClass, cx } from "@/components/ui";
import { ActionButton, inputClass } from "@/components/form";
import { PersonAvatar } from "@/components/person";
import { PersonLink } from "@/components/person-link";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { can } from "@/server/access/context";
import { getSection, listAssignableEducators, listMeetingRules, listRooms, listSessions, type SessionRow } from "@/server/services/academics";
import { sectionRoster } from "@/server/services/students";
import { addDays, isIsoDate } from "@/lib/dates";
import { intlLocale } from "@/lib/i18n";
import { fmtDate, firstParam, hm, labeler, listName } from "../labels";
import { archiveSectionAction, endAssignmentAction, endRuleAction, restoreSessionAction } from "../actions";
import { AddMeetingForm, AddOneOffForm, AssignTeacherForm, CancelSessionForm, EditSectionForm, EnrollPanel } from "./client";

export const metadata = { title: "Class" };

const SHORT = 8; // students shown before "more"

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function SectionPage({ params, searchParams }: { params: Promise<{ slug: string; sectionId: string }>; searchParams: SP }) {
  const { slug, sectionId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}`;
  if (!/^[0-9a-f-]{36}$/i.test(sectionId) || !can(ctx, "academics.view")) notFound();
  const onParam = firstParam(sp.on);
  const on = onParam && isIsoDate(onParam) ? onParam : ctx.today;

  let section;
  try {
    section = await getSection(ctx, sectionId, on);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const L = labeler(ctx.institution, t);
  const canManage = can(ctx, "academics.manage");
  const teaches = ctx.teachingSectionIds.includes(sectionId);
  const canTake = teaches && can(ctx, "attendance.take");
  const canViewRegisters = can(ctx, "attendance.view");
  const canEnroll = can(ctx, "students.enroll") && can(ctx, "students.view") && !section.archived_at;
  const from = addDays(ctx.today, -7);
  const to = addDays(ctx.today, 13);

  const [rules, sessions, roster, educators, rooms] = await Promise.all([
    listMeetingRules(ctx, sectionId),
    listSessions(ctx, { from, to, sectionIds: [sectionId] }),
    sectionRoster(ctx, sectionId, on).catch((e) => {
      if (e instanceof AppError && e.code === "forbidden") return null;
      throw e;
    }),
    canManage ? listAssignableEducators(ctx) : Promise.resolve([]),
    canManage ? listRooms(ctx) : Promise.resolve([]),
  ]);
  const campusRooms = rooms.filter((r) => r.campus_id === section.campus_id).map((r) => ({ id: r.id, name: r.name }));
  const todaySession = sessions.find((s) => s.date === ctx.today && s.status === "scheduled");
  const assignedIds = new Set(section.teachers.map((x) => x.person_id));
  const sectionWord = L.kind(section.kind);
  const full = section.capacity !== null && section.enrolled >= section.capacity;
  const workingDays = ctx.institution.working_days?.length ? ctx.institution.working_days : [1, 2, 3, 4, 5];
  const linkStudents = can(ctx, "students.view") || teaches;
  const upcoming = sessions.filter((s) => s.date >= ctx.today);
  const recent = sessions.filter((s) => s.date < ctx.today).reverse();

  const sessionItem = (s: SessionRow) => {
    const label = `${fmtDate(s.date, locale, { weekday: "short", day: "numeric", month: "short" })} ${hm(s.start_time)}`;
    const registerLink = s.status === "scheduled" && s.date <= ctx.today && (canTake || canViewRegisters);
    return (
      <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <p className={s.status === "cancelled" ? "font-medium text-ink-muted line-through" : "font-medium"}>
            {fmtDate(s.date, locale, { weekday: "long", day: "numeric", month: "short" })} · {hm(s.start_time)}–{hm(s.end_time)}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-ink-muted empty:hidden">
            {s.status === "cancelled" ? (
              <Badge tone="danger" icon={Ban}>
                {t("academics.sessions.cancelled")}
              </Badge>
            ) : s.register_status === "submitted" ? (
              <Badge tone="ok" icon={CheckCircle2}>
                {t("academics.sessions.submitted")}
              </Badge>
            ) : s.register_status === "draft" ? (
              <Badge tone="warn" icon={FileText}>
                {t("academics.sessions.draft")}
              </Badge>
            ) : null}
            {s.is_one_off && <Badge tone="navy">{t("academics.sessions.oneOff")}</Badge>}
            {s.room_name && <span>{s.room_name}</span>}
            {s.status === "cancelled" && s.cancel_reason && <span>· {s.cancel_reason}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {registerLink && (
            <Link href={`${base}/attendance/${s.id}`} className={buttonClass(canTake && s.register_status !== "submitted" ? "primary" : "secondary", "sm")}>
              <ClipboardCheck aria-hidden className="h-4 w-4" />
              {canTake && s.register_status !== "submitted" ? t("academics.sessions.takeAttendance") : t("academics.sessions.openRegister")}
            </Link>
          )}
          {canManage && s.status === "scheduled" && s.register_status !== "submitted" && <CancelSessionForm slug={slug} id={s.id} label={label} />}
          {canManage && s.status === "cancelled" && (
            <ActionButton action={restoreSessionAction} hidden={{ slug, id: s.id }} variant="ghost">
              {t("academics.sessions.restore")}
            </ActionButton>
          )}
        </div>
      </li>
    );
  };

  const rosterItem = (r: NonNullable<typeof roster>[number], i: number) => (
    <li key={r.person_id} className={cx("relative flex items-center gap-3 px-4 py-2 sm:px-5", linkStudents && "hover:bg-surface-2")}>
      <span className="w-5 text-right text-xs tabular-nums text-ink-muted">{i + 1}</span>
      <PersonAvatar kind="student" id={r.person_id} name={r.display_name} size="sm" />
      <p className="min-w-0 flex-1">
        {linkStudents ? (
          <PersonLink person={{ kind: "student", id: r.person_id, name: r.display_name }} href={`${base}/students/${r.person_id}`} className="font-medium text-ink after:absolute after:inset-0">
            {r.display_name}
          </PersonLink>
        ) : (
          <span className="font-medium">{r.display_name}</span>
        )}
        {r.local_name && <span lang="km" className="ml-2 text-sm text-ink-muted">{r.local_name}</span>}
      </p>
      <span className="font-mono text-xs text-ink-muted">{r.student_number}</span>
    </li>
  );
  /** Forms wait behind one line until someone needs them. */
  const fold = (title: string, children: ReactNode) => (
    <details className="border-t border-line">
      <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium text-brand-700 sm:px-5">{title}</summary>
      <div className="px-4 pb-5 pt-1 sm:px-5">{children}</div>
    </details>
  );

  return (
    <>
      <PageHeader
        lead={<ClassTile name={section.name} size="lg" className="animate-pop" />}
        title={section.name}
        back={{ href: `${base}/classes`, label: listName(ctx.institution, t, "classes") }}
        description={[sectionWord, section.course_code && section.course_name ? `${section.course_code} · ${section.course_name}` : section.course_name, section.period_name, section.campus_name].filter(Boolean).join(" · ")}
        actions={
          <>
            {todaySession && (canTake || canViewRegisters) && (
              <LinkButton href={`${base}/attendance/${todaySession.id}`}>
                <ClipboardCheck aria-hidden className="h-4 w-4" />
                {canTake ? t("academics.sessions.takeToday") : t("academics.sessions.openToday")}
              </LinkButton>
            )}
            {(can(ctx, "reports.view") || teaches) && (
              <LinkButton href={`${base}/reports/class-list/${sectionId}`} variant="secondary">
                <Printer aria-hidden className="h-4 w-4" />
                {t("academics.section.printList")}
              </LinkButton>
            )}
          </>
        }
      />
      {section.archived_at && (
        <p className="mb-4">
          <Badge tone="neutral">{t("academics.section.archived")}</Badge>
        </p>
      )}
      {!canManage && <p className="mb-4 text-sm text-ink-muted">{t("academics.section.readOnly")}</p>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card aria-labelledby="roster-h">
            <CardHeader
              id="roster-h"
              title={t("academics.roster.title")}
              description={
                section.capacity
                  ? t("academics.roster.countCap", { n: section.enrolled, cap: section.capacity, date: fmtDate(on, locale) })
                  : t("academics.roster.count", { n: section.enrolled, date: fmtDate(on, locale) })
              }
              actions={full ? <Badge tone="warn">{t("academics.classes.full")}</Badge> : undefined}
            />
            <details className="border-b border-line" open={on !== ctx.today}>
            <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium text-brand-700 sm:px-5">{t("academics.roster.otherDay")}</summary>
            <form method="get" className="flex flex-wrap items-end gap-2 px-4 pb-4 pt-1 sm:px-5">
              <div>
                <label htmlFor="roster-on" className="mb-1 block text-sm font-medium">
                  {t("academics.roster.asOf")}
                </label>
                <input id="roster-on" type="date" name="on" defaultValue={on} className={inputClass} />
              </div>
              <button type="submit" className={buttonClass("secondary")}>
                {t("academics.roster.show")}
              </button>
              {on !== ctx.today && (
                <Link href={`${base}/classes/${sectionId}`} className={buttonClass("ghost")}>
                  {t("common.today")}
                </Link>
              )}
              <p className="w-full text-xs text-ink-muted">{t("academics.roster.hint")}</p>
            </form>
            </details>
            {roster === null ? (
              <EmptyState icon={Users} title={t("academics.roster.noAccess")} />
            ) : roster.length === 0 ? (
              <EmptyState icon={Users} title={t("academics.roster.empty")} body={canEnroll ? t("academics.roster.emptyBody") : undefined} />
            ) : (
              <>
                <ol className="divide-y divide-line">{roster.slice(0, SHORT).map(rosterItem)}</ol>
                {roster.length > SHORT && (
                  <details className="border-t border-line">
                    <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium text-brand-700 sm:px-5">{t("academics.roster.more", { n: roster.length - SHORT })}</summary>
                    <ol start={SHORT + 1} className="divide-y divide-line border-t border-line">
                      {roster.slice(SHORT).map((x, i) => rosterItem(x, i + SHORT))}
                    </ol>
                  </details>
                )}
              </>
            )}
            {canEnroll && (
              <div className="border-t border-line p-4 sm:p-5">
                <EnrollPanel
                  slug={slug}
                  sectionId={sectionId}
                  defaultDate={section.start_date && section.start_date > ctx.today ? section.start_date : ctx.today}
                  enrolledIds={on === ctx.today ? (roster ?? []).map((r) => r.person_id) : []}
                  seatsLeft={section.capacity !== null ? section.capacity - section.enrolled : null}
                />
              </div>
            )}
          </Card>

          <Card aria-labelledby="sessions-h">
            <CardHeader id="sessions-h" title={t("academics.sessions.title")} description={t("academics.sessions.range", { from: fmtDate(ctx.today, locale), to: fmtDate(to, locale) })} />
            {upcoming.length === 0 ? (
              <EmptyState icon={CalendarClock} title={t("academics.sessions.none")} body={rules.length === 0 ? t("academics.sessions.noneBody") : undefined} />
            ) : (
              <>
                <ul className="divide-y divide-line">{upcoming.slice(0, 3).map(sessionItem)}</ul>
                {upcoming.length > 3 && (
                  <details className="border-t border-line">
                    <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium text-brand-700 sm:px-5">{t("academics.sessions.more", { n: upcoming.length - 3 })}</summary>
                    <ul className="divide-y divide-line border-t border-line">{upcoming.slice(3).map(sessionItem)}</ul>
                  </details>
                )}
              </>
            )}
            {recent.length > 0 && (
              <details className="border-t border-line">
                <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium sm:px-5">{t("academics.sessions.recent", { n: recent.length })}</summary>
                <ul className="divide-y divide-line">{recent.map(sessionItem)}</ul>
              </details>
            )}
            {canManage && !section.archived_at && fold(t("academics.sessions.addOneOffTitle"), <AddOneOffForm slug={slug} sectionId={sectionId} rooms={campusRooms} today={ctx.today} />)}
          </Card>
        </div>

        <div className="space-y-5">
          <Card aria-labelledby="teachers-h">
            <CardHeader id="teachers-h" title={L.label("educator")} />
            {section.teachers.length === 0 ? (
              <p className="px-4 py-3 text-sm sm:px-5">
                <Badge tone="warn">{t("academics.classes.noTeacher", { educator: L.label("educator") })}</Badge>
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {section.teachers.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                    <Avatar name={x.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{x.name}</p>
                      <p className="text-xs text-ink-muted">{t(`academics.teachers.${x.role === "assistant" ? "assistant" : "lead"}`)}</p>
                    </div>
                    {canManage && (
                      <ActionButton action={endAssignmentAction} hidden={{ slug, id: x.id }} confirm={t("academics.teachers.endConfirm", { name: x.name })} variant="ghost">
                        {t("academics.teachers.end")}
                      </ActionButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && !section.archived_at && fold(t("academics.teachers.addTitle"), <>
                {educators.filter((e) => !assignedIds.has(e.person_id)).length > 0 ? (
                  <AssignTeacherForm slug={slug} sectionId={sectionId} educators={educators.filter((e) => !assignedIds.has(e.person_id))} educatorLabel={L.label("educator")} today={ctx.today} />
                ) : (
                  <p className="text-sm text-ink-muted">
                    {t("academics.teachers.noneAvailable")}{" "}
                    {can(ctx, "employees.create") && (
                      <Link href={`${base}/employees/new`} className="font-medium text-brand-700 underline">
                        {t("academics.teachers.addEmployee")}
                      </Link>
                    )}
                  </p>
                )}
              </>)}
          </Card>

          <Card aria-labelledby="schedule-h">
            <CardHeader id="schedule-h" title={t("academics.schedule.title")} description={t("academics.schedule.hint")} />
            {rules.length === 0 ? (
              <p className="px-4 py-3 text-sm text-ink-muted sm:px-5">{t("academics.schedule.none")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {rules.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                    <div>
                      <p className="font-medium">
                        {t(`weekday.${r.weekday}`)} · {hm(r.start_time)}–{hm(r.end_time)}
                      </p>
                      {(r.room_name || section.room_name) && <p className="text-xs text-ink-muted">{r.room_name ?? section.room_name}</p>}
                    </div>
                    {canManage && (
                      <ActionButton action={endRuleAction} hidden={{ slug, id: r.id }} confirm={t("academics.schedule.endConfirm")} variant="ghost">
                        {t("academics.schedule.end")}
                      </ActionButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && !section.archived_at && fold(t("academics.schedule.addTitle"), <AddMeetingForm slug={slug} sectionId={sectionId} rooms={campusRooms} workingDays={workingDays} />)}
          </Card>

          <Card aria-labelledby="details-h">
            <CardHeader id="details-h" title={t("academics.section.details")} />
            <div className="p-4 sm:p-5">
              <DefList
                items={[
                  [t("academics.form.kind"), sectionWord],
                  [L.label("program"), section.program_name],
                  ...(section.kind !== "homeroom" || section.course_name
                    ? ([[L.label("course"), section.course_name ? [section.course_code, section.course_name].filter(Boolean).join(" · ") : null]] as [string, string | null][])
                    : []),
                  ...(L.tpl.usesCredits ? ([[t("academics.form.credits"), section.credits ? String(Number(section.credits)) : null]] as [string, string | null][]) : []),
                  [t("academics.rooms.room"), section.room_name],
                  [t("academics.form.capacity"), section.capacity ? String(section.capacity) : t("academics.section.noLimit")],
                  [t("academics.form.startDate"), fmtDate(section.start_date, locale)],
                  [t("academics.form.endDate"), fmtDate(section.end_date, locale)],
                ]}
              />
              {canManage && !section.archived_at && (
                <details className="mt-4">
                  <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-brand-700">{t("common.edit")}</summary>
                  <div className="mt-2">
                    <EditSectionForm slug={slug} section={section} rooms={campusRooms} />
                  </div>
                </details>
              )}
              {canManage && !section.archived_at && (
                <div className="mt-4 border-t border-line pt-4">
                  <ActionButton action={archiveSectionAction} hidden={{ slug, sectionId }} confirm={t("academics.section.archiveConfirm")} variant="ghost" redirectTo={`${base}/classes`}>
                    {t("academics.section.archive")}
                  </ActionButton>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
