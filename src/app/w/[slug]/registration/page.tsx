import Link from "next/link";
import { redirect } from "next/navigation";
import { BookOpen, CalendarClock, CheckCircle2, Clock, ShieldOff, Users, XCircle } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, cx } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canManageRegistration, studentOverview } from "@/server/services/registration";
import { intlLocale } from "@/lib/i18n";
import { fmtDate, firstParam } from "../classes/labels";
import { PHASE_TONE, fmtCredits, fmtInstant, meetingText, reasonText } from "./reasons";
import { RegisterButton } from "./client";

export const metadata = { title: "Registration" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function RegistrationPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/registration`;

  if (!moduleEnabled(ctx, "registration")) {
    return (
      <>
        <PageHeader title={t("registration.title")} />
        <Card>
          <EmptyState icon={ShieldOff} title={t("registration.moduleOff")} body={t("registration.moduleOffBody")} />
        </Card>
      </>
    );
  }
  if (!ctx.isStudent) {
    if (canManageRegistration(ctx)) redirect(`${base}/manage`);
    return (
      <>
        <PageHeader title={t("registration.title")} />
        <Card>
          <EmptyState icon={ShieldOff} title={t("registration.noAccess")} body={t("registration.noAccessBody")} />
        </Card>
      </>
    );
  }

  const periodParam = firstParam(sp.period);
  const view = await studentOverview(ctx, { periodId: periodParam && /^[0-9a-f-]{36}$/i.test(periodParam) ? periodParam : undefined });
  const w = view.window;
  const tz = ctx.institution.timezone;

  if (!w) {
    return (
      <>
        <PageHeader title={t("registration.title")} description={t("registration.intro")} />
        <Card>
          <EmptyState icon={CalendarClock} title={t("registration.window.none")} body={t("registration.window.noneBody")} />
        </Card>
      </>
    );
  }

  const limits =
    w.min_credits !== null && w.max_credits !== null
      ? t("registration.credits.limits", { min: fmtCredits(w.min_credits), max: fmtCredits(w.max_credits) })
      : w.max_credits !== null
        ? t("registration.credits.max", { max: fmtCredits(w.max_credits) })
        : w.min_credits !== null
          ? t("registration.credits.min", { min: fmtCredits(w.min_credits) })
          : t("registration.credits.none");
  const overMax = w.max_credits !== null && view.credits > w.max_credits;
  const underMin = w.min_credits !== null && view.credits < w.min_credits;

  return (
    <>
      <PageHeader title={t("registration.title")} description={t("registration.intro")} />
      <div className="space-y-5">
        {view.windows.length > 1 && (
          <nav aria-label={t("registration.window.choose")} className="flex flex-wrap gap-2">
            {view.windows.map((x) => (
              <Link
                key={x.id}
                href={`${base}?period=${x.period_id}`}
                aria-current={x.id === w.id ? "page" : undefined}
                className={cx(
                  "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
                  x.id === w.id ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
                )}
              >
                {x.period_name}
              </Link>
            ))}
          </nav>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title={t("registration.window.title")} description={w.period_name} actions={<Badge tone={PHASE_TONE[w.phase]} icon={Clock}>{t(`registration.phase.${w.phase}`)}</Badge>} />
            <ul className="space-y-1 px-4 py-3 text-sm text-ink sm:px-5">
              <li>{t("registration.window.opens", { date: fmtInstant(w.opens_at, locale, tz) })}</li>
              <li>{t("registration.window.addCloses", { date: fmtInstant(w.add_closes_at, locale, tz) })}</li>
              <li>{t("registration.window.dropCloses", { date: fmtInstant(w.drop_closes_at, locale, tz) })}</li>
            </ul>
          </Card>
          <Card>
            <CardHeader title={t("registration.credits.label")} description={limits} />
            <div className="px-4 py-3 sm:px-5">
              <p className={cx("text-2xl font-semibold tabular-nums", overMax || underMin ? "text-warn" : "text-ink")}>{t("registration.credits.total", { total: fmtCredits(view.credits) })}</p>
            </div>
          </Card>
        </div>

        <Card aria-labelledby="mine-title">
          <CardHeader id="mine-title" title={t("registration.mine.title")} />
          {view.mine.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("registration.mine.empty")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {view.mine.map((m) => {
                const name = [m.course_code, m.course_name].filter(Boolean).join(" ") || m.section_name;
                return (
                  <li key={m.enrollment_id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{name}</p>
                      <p className="text-sm text-ink-muted">
                        {m.section_name} · {t("registration.credits.count", { n: fmtCredits(m.credits) })}
                      </p>
                      {m.meetings.length > 0 && <p className="text-sm text-ink-muted">{meetingText(t, m.meetings)}</p>}
                      <p className="text-xs text-ink-muted">{t("registration.mine.since", { date: fmtDate(m.start_date, locale) })}</p>
                    </div>
                    <div className="w-full sm:w-auto">
                      <RegisterButton slug={slug} mode="drop" id={m.enrollment_id} disabled={!w.dropOpen} confirmText={t("registration.action.confirmDrop", { name })} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {!w.dropOpen && view.mine.length > 0 && (
            <p className="border-t border-line px-4 py-2 text-xs text-ink-muted sm:px-5">{t(w.phase === "upcoming" ? "registration.reason.dropNotOpen" : "registration.reason.dropClosed")}</p>
          )}
        </Card>

        <Card aria-labelledby="offered-title">
          <CardHeader id="offered-title" title={t("registration.available.title")} description={t("registration.available.description", { period: w.period_name })} />
          {view.sections.length === 0 ? (
            <EmptyState icon={BookOpen} title={t("registration.available.empty")} />
          ) : (
            <ul className="divide-y divide-line">
              {view.sections.map((s) => {
                const name = [s.course_code, s.course_name].filter(Boolean).join(" ");
                return (
                  <li key={s.id} className="px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="font-medium text-ink">{name}</h3>
                        <p className="text-sm text-ink-muted">
                          {s.name} · {t("registration.credits.count", { n: fmtCredits(s.credits) })}
                        </p>
                        <p className="text-sm text-ink-muted">{s.meetings.length ? meetingText(t, s.meetings) : t("registration.available.noMeetings")}</p>
                        <p className="text-sm text-ink-muted">{s.teachers.length ? t("registration.available.teachers", { names: s.teachers.join(", ") }) : t("registration.available.noTeacher")}</p>
                        <p className="mt-1 flex flex-wrap gap-1.5">
                          <Badge tone={s.seats_left === 0 ? "danger" : "neutral"} icon={Users}>
                            {s.seats_left === null ? t("registration.available.noSeatLimit") : s.seats_left === 0 ? t("registration.available.full") : t("registration.available.seatsLeft", { n: s.seats_left })}
                          </Badge>
                          {s.registered ? (
                            <Badge tone="ok" icon={CheckCircle2}>
                              {t("registration.available.registered")}
                            </Badge>
                          ) : s.reasons.length ? (
                            <Badge tone="warn" icon={XCircle}>
                              {t("registration.available.cannotAdd")}
                            </Badge>
                          ) : (
                            <Badge tone="brand" icon={CheckCircle2}>
                              {t("registration.available.canAdd")}
                            </Badge>
                          )}
                        </p>
                      </div>
                      {!s.registered && s.reasons.length === 0 && (
                        <div className="w-full sm:w-auto">
                          <RegisterButton slug={slug} mode="add" id={s.id} confirmText={t("registration.action.confirmAdd", { name, credits: fmtCredits(s.credits) })} />
                        </div>
                      )}
                    </div>
                    {!s.registered && s.reasons.length > 0 && (
                      <Alert tone="warning" className="mt-2" title={t("registration.action.why")}>
                        <ul className="list-disc pl-4">
                          {s.reasons.map((r, i) => (
                            <li key={i}>{reasonText(t, r)}</li>
                          ))}
                        </ul>
                      </Alert>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {canManageRegistration(ctx) && (
          <LinkButton href={`${base}/manage`} variant="secondary">
            {t("registration.manageLink")}
          </LinkButton>
        )}
      </div>
    </>
  );
}
