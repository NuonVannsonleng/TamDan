import { notFound } from "next/navigation";
import { Ban, CalendarClock, History } from "lucide-react";
import { sendsNotice } from "@/server/services/auto-notices";
import { Alert, Avatar, Card, CardHeader, ClassTile, EmptyState, PageHeader } from "@/components/ui";
import { Ring } from "@/components/figures";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { getRegister, type RegisterView } from "@/server/services/attendance";
import { COVER_GRACE_DAYS } from "@/server/services/cover";
import { addDays, hhmm } from "@/lib/dates";
import { MarkBadge, RateFigure, RegisterBadge, FormulaNote } from "../badges";
import { fmtDate, fmtDateTime, fmtWeekdayDate, isUuid } from "../format";
import { RegisterEditor } from "./register-editor";
import { CorrectEntry } from "./corrections";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("attendance.list.title") };
}

const hasKhmer = (s: string) => /[\u1780-\u17FF]/.test(s);

export default async function RegisterPage({ params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  const { slug, sessionId } = await params;
  if (!isUuid(sessionId)) notFound();
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  let view: RegisterView;
  try {
    view = await getRegister(ctx, sessionId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const { session: s, register: reg, entries, access, covers } = view;
  const base = `/w/${slug}`;
  const title = s.course_name && s.course_name !== s.section_name ? `${s.course_name} · ${s.section_name}` : s.section_name;
  const submitted = reg?.status === "submitted";
  const cancelled = s.status === "cancelled";
  const future = s.date > ctx.today;
  const canEdit = access.take && !submitted && !cancelled && !future;
  const tz = ctx.institution.timezone;

  return (
    <>
      <PageHeader
        back={{ href: `${base}/attendance?date=${s.date}`, label: t("attendance.register.back") }}
        lead={<ClassTile name={s.section_name} size="lg" />}
        title={title}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-base tabular-nums text-ink">
              {fmtWeekdayDate(locale, s.date)}, {hhmm(s.start_time)}–{hhmm(s.end_time)}
            </span>
            <RegisterBadge sessionStatus={s.status} registerStatus={reg?.status ?? null} />
          </span>
        }
      />

      {/* Folded, so the first learner is on the screen at once, also on a phone. */}
      <details className="-mt-3 mb-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-medium text-brand-700">{t("attendance.register.details")}</summary>
        <Card className="mt-1">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 text-sm sm:grid-cols-4 sm:px-5">
            <Info label={t("attendance.register.group")} value={s.section_name} />
            <Info label={t("attendance.register.instructors")} value={s.teachers.length ? s.teachers.map((x) => x.name).join(", ") : t("attendance.list.noTeacher")} />
            <Info label={t("attendance.register.room")} value={s.room_name ?? t("attendance.register.noRoom")} />
            <Info label={t("attendance.register.campus")} value={s.campus_name} />
          </dl>
          <p className="border-t border-line px-4 py-2 text-sm text-ink-muted sm:px-5">{t(submitted ? "attendance.submitted.snapshot" : "attendance.register.roster", { date: fmtDate(locale, s.date), count: entries.length })}</p>
        </Card>
      </details>

      {covers.map((c, i) => (
        <Alert key={i} tone="info" className="mb-4">
          {c.cover_person_id === ctx.personId
            ? t("leave.mark.registerMine", { absent: c.absent_name, date: fmtDate(locale, addDays(s.date, COVER_GRACE_DAYS)) })
            : t("leave.mark.registerCover", { cover: c.cover_name, absent: c.absent_name })}
        </Alert>
      ))}

      {cancelled ? (
        <Card>
          <EmptyState icon={Ban} title={t("attendance.status.cancelled")} body={t("attendance.register.cancelled")} />
        </Card>
      ) : submitted ? (
        <SubmittedView view={view} slug={slug} locale={locale} tz={tz} t={t} />
      ) : future ? (
        <Card>
          <EmptyState icon={CalendarClock} title={t("attendance.status.notStarted")} body={t("attendance.register.future", { date: fmtDate(locale, s.date, "long") })} />
        </Card>
      ) : canEdit ? (
        <>
          {sendsNotice(ctx, "absence") && <p className="mb-3 text-sm text-ink-muted">{t("messaging.autoSettings.absenceNote")}</p>}
          <RegisterEditor
            slug={slug}
            sessionId={s.id}
            timezone={tz}
            initialVersion={reg?.version ?? 0}
            initialSavedAt={reg ? new Date(reg.updated_at).toISOString() : null}
            rows={entries.map((e) => ({ personId: e.person_id, displayName: e.display_name, localName: e.local_name, studentNumber: e.student_number }))}
            marks={Object.fromEntries(entries.map((e) => [e.person_id, { status: e.status, note: e.note }]))}
          />
        </>
      ) : (
        // Viewer (e.g. director) of a register that is not submitted: no draft marks, nobody counted.
        <Card>
          <div className="p-4 sm:p-5">
            <Alert tone="info" title={t("attendance.register.notSubmittedTitle")}>
              {t("attendance.register.notSubmittedBody")}
              {!access.take && <p className="mt-1">{t("attendance.register.notTeacher")}</p>}
            </Alert>
            {entries.length > 0 && (
              <ul className="mt-4 divide-y divide-line text-sm">
                {entries.map((e) => (
                  <li key={e.person_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {e.display_name}
                      <span className="ml-2 text-xs text-ink-muted">{e.student_number}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-ink">{value}</dd>
    </div>
  );
}

function SubmittedView({
  view,
  slug,
  locale,
  tz,
  t,
}: {
  view: RegisterView;
  slug: string;
  locale: Awaited<ReturnType<typeof getLocale>>;
  tz: string;
  t: Awaited<ReturnType<typeof getT>>;
}) {
  const { register: reg, entries, summary, access, corrections } = view;
  const at = reg?.submitted_at ? fmtDateTime(locale, reg.submitted_at, tz) : "";
  return (
    <div className="space-y-4">
      <Alert tone="success" title={t("attendance.submitted.title")}>
        {reg?.submitted_by_name ? t("attendance.submitted.by", { name: reg.submitted_by_name, time: at }) : t("attendance.submitted.byUnknown", { time: at })}
      </Alert>

      <Card>
        <h2 className="sr-only">{t("attendance.register.totals")}</h2>
        <div className="flex flex-col gap-5 p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="flex items-center gap-4">
            {summary.rate !== null && (
              <Ring value={summary.rate} label={t("attendance.rate.counts", { attended: summary.attended, eligible: summary.eligible })} size={88} stroke={9}>
                <span className="text-lg font-bold tabular-nums text-ink">{Math.round(summary.rate * 100)}%</span>
              </Ring>
            )}
            <div>
              <p className="text-sm text-ink-muted">{t("attendance.rate.label")}</p>
              <RateFigure r={summary} showFormula={false} />
            </div>
          </div>
          <ul className="grid flex-1 grid-cols-4 gap-2 text-center">
            {(["present", "late", "absent", "excused"] as const).map((k) => (
              <li key={k} className="rounded-xl bg-surface-2 px-1 py-3">
                <strong className="block text-2xl tabular-nums text-ink">{summary[k]}</strong>
                <span className="block break-words text-xs text-ink-muted">{t(`attendance.mark.${k}`)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t border-line px-4 py-2.5 sm:px-5">
          <FormulaNote />
        </div>
      </Card>

      <Card>
        <CardHeader title={t("attendance.list.learners", { count: entries.length })} />
        <ul className="divide-y divide-line">
          {entries.map((e) => (
            <li key={e.person_id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
              <Avatar name={e.display_name} />
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words text-ink">{e.display_name}</p>
                {e.local_name && (
                  <p className="text-sm break-words text-ink" lang={hasKhmer(e.local_name) ? "km" : undefined}>
                    {e.local_name}
                  </p>
                )}
                <p className="text-xs text-ink-muted">{t("attendance.register.id", { id: e.student_number })}</p>
                {e.note && (
                  <p className="mt-1 text-sm text-ink-muted">
                    <span className="font-medium">{t("attendance.submitted.note")}:</span> {e.note}
                  </p>
                )}
              </div>
              <div className="flex max-w-[45%] flex-col items-end gap-1 text-right">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <MarkBadge mark={e.status} />
                  {e.corrected && e.original_status && (
                    <span className="text-xs text-ink-muted">
                      {t("attendance.submitted.corrected")} · {t("attendance.submitted.original", { mark: t(`attendance.mark.${e.original_status}`) })}
                    </span>
                  )}
                </div>
                {access.correct && e.entry_id && e.status && <CorrectEntry slug={slug} entryId={e.entry_id} name={e.display_name} current={e.status} />}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader title={t("attendance.submitted.history")} />
        {corrections.length === 0 ? (
          <EmptyState icon={History} title={t("attendance.submitted.historyEmpty")} />
        ) : (
          <ol className="divide-y divide-line">
            {corrections.map((c) => (
              <li key={c.id} className="px-4 py-3 text-sm sm:px-5">
                <p className="font-medium text-ink">
                  {c.person_name}:{" "}
                  {t("attendance.submitted.change", { old: t(`attendance.mark.${c.old_status}`), new: t(`attendance.mark.${c.new_status}`) })}
                </p>
                <p className="mt-0.5 text-ink">{c.reason}</p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {t("attendance.submitted.editor", { name: c.editor })} · <time dateTime={new Date(c.created_at).toISOString()}>{fmtDateTime(locale, c.created_at, tz)}</time>
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
