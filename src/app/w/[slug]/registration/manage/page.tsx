import Link from "next/link";
import { CalendarClock, Clock, History, ListChecks, ShieldOff, Users } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th, cx } from "@/components/ui";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listCourses, listPeriods } from "@/server/services/academics";
import {
  canManageRegistration,
  dateToZonedLocal,
  listPrerequisites,
  listWindows,
  overrideCandidates,
  windowRoster,
  type WindowRow,
} from "@/server/services/registration";
import { intlLocale } from "@/lib/i18n";
import { addDays } from "@/lib/dates";
import { firstParam, fmtDate } from "../../classes/labels";
import { PHASE_TONE, fmtCredits, fmtInstant } from "../reasons";
import { addPrerequisiteAction, overrideDropAction, removePrerequisiteAction, saveWindowAction } from "../actions";
import { OverrideAddForm } from "../client";

export const metadata = { title: "Manage registration" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ManageRegistrationPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const tz = ctx.institution.timezone;
  const base = `/w/${slug}/registration`;

  if (!moduleEnabled(ctx, "registration") || !canManageRegistration(ctx)) {
    return (
      <>
        <PageHeader title={t("registration.manage.title")} />
        <Card>
          <EmptyState
            icon={ShieldOff}
            title={moduleEnabled(ctx, "registration") ? t("registration.manage.noAccess") : t("registration.moduleOff")}
            body={moduleEnabled(ctx, "registration") ? t("registration.noAccessBody") : t("registration.moduleOffBody")}
          />
        </Card>
      </>
    );
  }

  const isManager = can(ctx, "registration.manage");
  const [windows, periods, courses, prereqs] = await Promise.all([
    isManager ? listWindows(ctx) : Promise.resolve([] as WindowRow[]),
    isManager && can(ctx, "academics.view") ? listPeriods(ctx) : Promise.resolve([]),
    listCourses(ctx),
    listPrerequisites(ctx),
  ]);
  const windowParam = firstParam(sp.window);
  const current =
    windows.find((w) => w.id === windowParam) ?? windows.find((w) => w.phase === "open") ?? windows.find((w) => w.phase === "drop_only") ?? windows[0] ?? null;
  const [roster, candidates] = await Promise.all([current ? windowRoster(ctx, current.id) : Promise.resolve(null), isManager ? overrideCandidates(ctx) : Promise.resolve([])]);
  const windowByPeriod = new Map(windows.map((w) => [w.period_id, w]));
  // Terms, semesters and intakes (and years without sub-periods) that are not closed, plus any with a window.
  const periodRows = periods.filter(
    (p) => windowByPeriod.has(p.id) || (p.status !== "closed" && (p.kind !== "year" || !periods.some((c) => c.parent_id === p.id))),
  );
  const courseOptions = courses.map((c) => ({ value: c.id, label: [c.code, c.name].filter(Boolean).join(" ") }));
  const defaultOpen = dateToZonedLocal(new Date(), tz);

  return (
    <>
      <PageHeader
        title={t("registration.manage.title")}
        description={t("registration.manage.intro")}
        actions={
          ctx.isStudent ? (
            <LinkButton href={base} variant="secondary">
              {t("registration.studentView")}
            </LinkButton>
          ) : undefined
        }
      />
      <div className="space-y-5">
        {isManager && (
          <Card aria-labelledby="windows-title">
            <CardHeader id="windows-title" title={t("registration.manage.windows")} description={`${t("registration.manage.windowsIntro")} ${t("registration.manage.tzHint", { tz })}`} />
            {periodRows.length === 0 ? (
              <EmptyState
                icon={CalendarClock}
                title={t("registration.manage.noPeriods")}
                actions={
                  <LinkButton href={`/w/${slug}/calendar`} variant="secondary">
                    {t("nav.calendar")}
                  </LinkButton>
                }
              />
            ) : (
              <ul className="divide-y divide-line">
                {periodRows.map((p) => {
                  const w = windowByPeriod.get(p.id);
                  return (
                    <li key={p.id} className="px-4 py-4 sm:px-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-medium text-ink">{p.name}</h3>
                          <p className="text-sm text-ink-muted">
                            {fmtDate(p.start_date, locale)} – {fmtDate(p.end_date, locale)}
                          </p>
                          {w && (
                            <ul className="mt-1 text-sm text-ink">
                              <li>{t("registration.window.opens", { date: fmtInstant(w.opens_at, locale, tz) })}</li>
                              <li>{t("registration.window.addCloses", { date: fmtInstant(w.add_closes_at, locale, tz) })}</li>
                              <li>{t("registration.window.dropCloses", { date: fmtInstant(w.drop_closes_at, locale, tz) })}</li>
                              <li className="text-ink-muted">
                                {w.min_credits !== null || w.max_credits !== null
                                  ? t("registration.credits.limits", { min: fmtCredits(w.min_credits) || "0", max: fmtCredits(w.max_credits) || "—" })
                                  : t("registration.credits.none")}
                              </li>
                            </ul>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {w ? (
                            <>
                              <Badge tone={PHASE_TONE[w.phase]} icon={Clock}>
                                {t(`registration.phase.${w.phase}`)}
                              </Badge>
                              <Link href={`?window=${w.id}#roster-title`} className="inline-flex min-h-10 items-center text-sm font-medium text-brand-700 hover:underline">
                                {t("registration.manage.viewRegistrations")}
                              </Link>
                            </>
                          ) : (
                            <Badge>{t("registration.manage.noWindow")}</Badge>
                          )}
                        </div>
                      </div>
                      <details className="mt-2">
                        <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">
                          {w ? t("registration.manage.edit") : t("registration.manage.create")}
                        </summary>
                        <ActionForm action={saveWindowAction} successMessage={t("registration.manage.saved")} className="mt-3 space-y-4">
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="periodId" value={p.id} />
                          <div className="grid gap-4 sm:grid-cols-3">
                            <TextField name="opensAt" type="datetime-local" required label={t("registration.manage.opensAt")} defaultValue={w ? dateToZonedLocal(new Date(w.opens_at), tz) : defaultOpen} />
                            <TextField
                              name="addClosesAt"
                              type="datetime-local"
                              required
                              label={t("registration.manage.addClosesAt")}
                              defaultValue={w ? dateToZonedLocal(new Date(w.add_closes_at), tz) : `${addDays(ctx.today, 14)}T23:59`}
                            />
                            <TextField
                              name="dropClosesAt"
                              type="datetime-local"
                              required
                              label={t("registration.manage.dropClosesAt")}
                              defaultValue={w ? dateToZonedLocal(new Date(w.drop_closes_at), tz) : `${addDays(ctx.today, 21)}T23:59`}
                            />
                          </div>
                          <div className="grid gap-4 sm:grid-cols-3">
                            <TextField name="minCredits" type="number" inputMode="decimal" min={0} step="0.5" label={t("registration.manage.minCredits")} defaultValue={fmtCredits(w?.min_credits)} />
                            <TextField name="maxCredits" type="number" inputMode="decimal" min={0} step="0.5" label={t("registration.manage.maxCredits")} defaultValue={fmtCredits(w?.max_credits)} />
                          </div>
                          <SubmitButton>{t("registration.manage.save")}</SubmitButton>
                        </ActionForm>
                      </details>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        )}

        <Card aria-labelledby="prereq-title">
          <CardHeader id="prereq-title" title={t("registration.prereq.title")} description={t("registration.prereq.intro")} />
          {prereqs.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("registration.prereq.empty")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {prereqs.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <p className="min-w-0 text-sm text-ink">
                    <span className="font-medium">{[p.course_code, p.course_name].filter(Boolean).join(" ")}</span>
                    <span className="text-ink-muted"> → {t("registration.prereq.requires")}: </span>
                    {[p.requires_code, p.requires_name].filter(Boolean).join(" ")}
                    <span className="text-ink-muted"> · {p.min_percent !== null ? `≥ ${fmtCredits(p.min_percent)}%` : t("registration.prereq.anyPass")}</span>
                  </p>
                  <ActionButton action={removePrerequisiteAction} hidden={{ slug, id: p.id }} confirm={t("registration.prereq.removeConfirm")}>
                    {t("registration.prereq.remove")}
                  </ActionButton>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line p-4 sm:p-5">
            {courseOptions.length < 2 ? (
              <p className="text-sm text-ink-muted">{t("registration.prereq.noCourses")}</p>
            ) : (
              <ActionForm action={addPrerequisiteAction} successMessage={t("registration.prereq.added")} resetOnSuccess className="space-y-4">
                <input type="hidden" name="slug" value={slug} />
                <div className="grid gap-4 sm:grid-cols-3">
                  <SelectField name="courseId" required label={t("registration.prereq.course")} options={courseOptions} placeholder="—" />
                  <SelectField name="requiresCourseId" required label={t("registration.prereq.requires")} options={courseOptions} placeholder="—" />
                  <TextField name="minPercent" type="number" inputMode="decimal" min={0} max={100} step="0.01" label={t("registration.prereq.minPercent")} />
                </div>
                <SubmitButton>{t("registration.prereq.add")}</SubmitButton>
              </ActionForm>
            )}
          </div>
        </Card>

        {isManager && current && roster && (
          <>
            <Card aria-labelledby="roster-title">
              <CardHeader
                id="roster-title"
                title={t("registration.roster.title")}
                description={t("registration.roster.description", { period: current.period_name, phase: t(`registration.phase.${current.phase}`) })}
              />
              {windows.length > 1 && (
                <nav aria-label={t("registration.roster.chooseWindow")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
                  {windows.map((w) => (
                    <Link
                      key={w.id}
                      href={`?window=${w.id}#roster-title`}
                      aria-current={w.id === current.id ? "page" : undefined}
                      className={cx(
                        "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
                        w.id === current.id ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
                      )}
                    >
                      {w.period_name}
                    </Link>
                  ))}
                </nav>
              )}
              {roster.sections.length === 0 ? (
                <EmptyState icon={ListChecks} title={t("registration.roster.empty")} />
              ) : (
                <ul className="divide-y divide-line">
                  {roster.sections.map((s) => (
                    <li key={s.id} className="px-4 py-3 sm:px-5">
                      <details>
                        <summary className="flex min-h-10 cursor-pointer flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 font-medium text-ink">
                            {[s.course_code, s.course_name].filter(Boolean).join(" ")} <span className="font-normal text-ink-muted">· {s.name}</span>
                          </span>
                          <Badge tone={s.capacity !== null && s.students.length >= s.capacity ? "warn" : "neutral"} icon={Users}>
                            {s.capacity !== null ? t("registration.roster.ofCapacity", { n: s.students.length, cap: s.capacity }) : t("registration.roster.count", { n: s.students.length })}
                          </Badge>
                        </summary>
                        {s.students.length === 0 ? (
                          <p className="mt-2 text-sm text-ink-muted">{t("registration.roster.noStudents")}</p>
                        ) : (
                          <ul className="mt-2 space-y-3">
                            {s.students.map((st) => (
                              <li key={st.enrollment_id} className="rounded-lg border border-line p-3">
                                <p className="text-sm text-ink">
                                  <Link href={`/w/${slug}/students/${st.person_id}`} className="font-medium text-brand-700 hover:underline">
                                    {st.display_name}
                                  </Link>{" "}
                                  <span className="text-ink-muted">
                                    {st.student_number} · {t("registration.mine.since", { date: fmtDate(st.start_date, locale) })}
                                  </span>
                                </p>
                                <details className="mt-1">
                                  <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-danger hover:underline">{t("registration.roster.dropOverride")}</summary>
                                  <ActionForm action={overrideDropAction} confirm={t("registration.override.dropConfirm")} successMessage={t("registration.override.dropped")} className="mt-2 space-y-3">
                                    <input type="hidden" name="slug" value={slug} />
                                    <input type="hidden" name="enrollmentId" value={st.enrollment_id} />
                                    <TextField name="reason" required maxLength={500} label={t("registration.override.reason")} hint={t("registration.override.reasonHint")} />
                                    <SubmitButton variant="danger" size="sm">
                                      {t("registration.roster.dropOverride")}
                                    </SubmitButton>
                                  </ActionForm>
                                </details>
                              </li>
                            ))}
                          </ul>
                        )}
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card aria-labelledby="override-title">
              <CardHeader id="override-title" title={t("registration.override.title")} description={t("registration.override.intro")} />
              <div className="p-4 sm:p-5">
                <OverrideAddForm
                  slug={slug}
                  students={candidates.map((c) => ({ value: c.person_id, label: `${c.display_name} (${c.student_number})` }))}
                  sections={roster.sections.map((s) => ({ value: s.id, label: `${[s.course_code, s.course_name].filter(Boolean).join(" ")} · ${s.name}` }))}
                />
              </div>
            </Card>

            <Card aria-labelledby="events-title">
              <CardHeader id="events-title" title={t("registration.roster.events")} />
              {roster.events.length === 0 ? (
                <EmptyState icon={History} title={t("registration.roster.noEvents")} />
              ) : (
                <Table caption={t("registration.roster.events")}>
                  <thead>
                    <tr>
                      <Th>{t("common.date")}</Th>
                      <Th>{t("registration.override.student")}</Th>
                      <Th>{t("registration.override.section")}</Th>
                      <Th>{t("common.status")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {roster.events.map((e) => (
                      <tr key={e.id}>
                        <Td className="whitespace-nowrap">{fmtInstant(e.created_at, locale, tz)}</Td>
                        <Td>
                          {e.display_name} <span className="text-ink-muted">{e.student_number}</span>
                        </Td>
                        <Td>{e.section_name}</Td>
                        <Td>
                          <span className="font-medium">{t(`registration.roster.eventAction.${e.action}`)}</span>
                          {e.by_name && <span className="text-ink-muted"> · {t("registration.roster.by", { name: e.by_name })}</span>}
                          {e.reason && <p className="text-xs text-ink-muted">{e.reason}</p>}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </>
        )}
      </div>
    </>
  );
}
