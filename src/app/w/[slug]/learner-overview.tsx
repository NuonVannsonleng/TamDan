// The first thing a learner or guardian sees: next classes, newest scores, what is owed, attendance.
import Link from "next/link";
import { CalendarDays, CheckCircle2, ClipboardCheck, GraduationCap, QrCode, Wallet, type LucideIcon } from "lucide-react";
import { Avatar, Badge, Card, LinkButton, cx } from "@/components/ui";
import { Ring } from "@/components/figures";
import { hueOf } from "@/lib/hues";
import type { Locale, TFn } from "@/lib/i18n";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { hhmm } from "@/lib/dates";
import type { LearnerOverview as Overview } from "@/server/services/portal";
import { MarkBadge } from "./attendance/badges";
import { pct } from "./attendance/rate";
import { fmtDate, fmtWeekdayDate } from "./attendance/format";
import { sessionTitle } from "./attendance/session-card";
import { fmtDate as feeDate } from "./finance/payments/ui";
import { fmtPct, scoreText, sectionTitle } from "./gradebook/ui";

type PartName = "schedule" | "scores" | "fees" | "attendance";

function Block({ icon: Icon, title, href, link, children }: { icon: LucideIcon; title: string; href?: string; link?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col bg-card px-4 pb-2 pt-4 sm:px-5">
      <h3 className="mb-3 flex items-center gap-2 font-semibold text-heading">
        <Icon aria-hidden className="h-5 w-5 text-brand-700" />
        {title}
      </h3>
      <div className="flex-1">{children}</div>
      {href && (
        <Link href={href} className="mt-1 inline-flex min-h-11 items-center self-start text-sm font-medium text-brand-700 hover:underline">
          {link}
        </Link>
      )}
    </section>
  );
}

export function LearnerOverview({ base, today, now, o, t, locale, parts = ["schedule", "scores", "fees", "attendance"] }: { base: string; today: string; now: string; o: Overview; t: TFn; locale: Locale; parts?: PartName[] }) {
  const child = `${base}/learners?learner=${o.person_id}`;
  const quiet = (key: string) => <p className="text-sm text-ink-muted">{t(key)}</p>;
  const hidden = quiet("portal.notShared");
  const show = (p: PartName) => parts.includes(p) && o[p] !== "off";
  return (
    <Card aria-labelledby={`learner-${o.person_id}`} className="overflow-hidden">
      <h2 id={`learner-${o.person_id}`} className={o.self ? "sr-only" : "flex flex-wrap items-center gap-x-2 border-b border-line bg-navy-50 px-4 py-3 font-semibold text-heading sm:px-5"}>
        {!o.self && <Avatar name={o.display_name} size="sm" />}
        <span className="break-words">{o.self ? t("portal.mine") : o.display_name}</span>
        {!o.self && <span className="text-sm font-normal text-ink-muted">{o.student_number}</span>}
      </h2>
      {/* Hairlines between the parts; an odd last one takes the full width. */}
      <div className="grid gap-px bg-line md:grid-cols-2 md:*:last:odd:col-span-2">
        {show("schedule") && (
          <Block icon={CalendarDays} title={t("portal.schedule")} href={o.schedule === "hidden" ? undefined : o.self ? `${base}/timetable` : `${child}#schedule`} link={t("portal.scheduleAll")}>
            {o.schedule === "hidden" || o.schedule === "off" ? (
              hidden
            ) : !o.schedule.day ? (
              quiet("portal.noClasses")
            ) : (
              <>
                <p className="mb-1 text-sm text-ink-muted">{o.schedule.day === today ? t("nav.today") : fmtWeekdayDate(locale, o.schedule.day)}</p>
                <ul className="space-y-2">
                  {o.schedule.sessions.map((s) => (
                    <li key={s.id} data-hue={hueOf(s.section_name)} className={cx("flex gap-3 rounded-xl border-l-4 px-3 py-2", s.date === today && hhmm(s.end_time) <= now ? "border-line bg-surface-2" : "border-hue bg-hue-50")}>
                      <span className="shrink-0 tabular-nums text-ink-muted">{hhmm(s.start_time)}</span>
                      <span className="min-w-0">
                        <span className={s.status === "cancelled" ? "break-words line-through" : "break-words font-medium"}>{sessionTitle(s)}</span>
                        {s.room_name && <span className="text-ink-muted"> {s.room_name}</span>} {s.status === "cancelled" && <Badge tone="warn">{t("people.learners.cancelled")}</Badge>}
                        {s.status !== "cancelled" && s.date === today && hhmm(s.start_time) <= now && now < hhmm(s.end_time) && <Badge tone="brand">{t("home.now")}</Badge>}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Block>
        )}
        {show("scores") && (
          <Block icon={GraduationCap} title={t("portal.scores")} href={o.scores === "hidden" ? undefined : o.self ? `${base}/my-results` : `${base}/learners/${o.person_id}/results`} link={t("portal.scoresAll")}>
            {o.scores === "hidden" || o.scores === "off" ? (
              hidden
            ) : !o.scores.length ? (
              quiet("portal.noScores")
            ) : (
              <ul className="space-y-3">
                {o.scores.map((a) => (
                  <li key={a.id}>
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block break-words font-medium">{a.title}</span>
                        <span className="block text-sm text-ink-muted">
                          {sectionTitle({ name: a.section_name, course_name: a.course_name })}
                          {a.assessment_date && `, ${fmtDate(locale, a.assessment_date)}`}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <strong className="block">{scoreText(t, a, a.max_score)}</strong>
                        {a.percent !== null && <span className="block text-sm text-ink-muted">{fmtPct(a.percent)}</span>}
                      </span>
                    </div>
                    {a.percent !== null && (
                      <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div className="bar-fill h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, Math.max(0, a.percent))}%` }} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Block>
        )}
        {show("fees") && (
          <Block icon={Wallet} title={t("portal.fees")} href={o.fees === "hidden" ? undefined : `${base}/fees?learner=${o.person_id}`} link={t("portal.feesAll")}>
            {o.fees === "hidden" || o.fees === "off" ? (
              hidden
            ) : o.fees.every((f) => f.balanceMinor <= 0) ? (
              <p className="flex items-center gap-2 font-medium text-ok">
                <CheckCircle2 aria-hidden className="h-5 w-5" />
                {t("portal.nothingOwed")}
              </p>
            ) : (
              o.fees
                .filter((f) => f.balanceMinor > 0)
                .map((f) => (
                  <div key={f.currency} className="mb-2">
                    <p className="text-sm text-ink-muted">{t("portal.leftToPay")}</p>
                    <p className="text-2xl font-semibold tabular-nums">{formatMoney(f.balanceMinor, f.currency)}</p>
                    {f.overdueMinor > 0 && <p className="text-sm font-medium text-danger">{t("portal.overdue", { amount: formatMoney(f.overdueMinor, f.currency) })}</p>}
                    {f.next && <p className="text-sm">{t("portal.nextPayment", { amount: formatMoney(f.next.amountMinor, f.currency), date: feeDate(f.next.dueDate, intlLocale(locale)) })}</p>}
                  </div>
                ))
            )}
            {o.canPay && (
              <LinkButton href={`${base}/fees/pay?learner=${o.person_id}`} className="mt-2">
                <QrCode aria-hidden className="h-4 w-4" />
                {t("khqr.payNow")}
              </LinkButton>
            )}
          </Block>
        )}
        {show("attendance") && (
          <Block icon={ClipboardCheck} title={t("portal.attendance")} href={o.attendance === "hidden" ? undefined : o.self ? `${base}/my-attendance` : `${child}#attendance`} link={t("portal.attendanceAll")}>
            {o.attendance === "hidden" || o.attendance === "off" ? (
              hidden
            ) : (
              <>
                {o.attendance.summary.rate === null ? (
                  <p className="text-sm text-ink-muted">{t(o.attendance.rows.length ? "attendance.rate.noEligible" : "attendance.rate.noSubmitted")}</p>
                ) : (
                  <div className="flex items-center gap-4">
                    <Ring size={84} stroke={9} value={o.attendance.summary.rate} label={pct(o.attendance.summary.rate)}>
                      <span className="font-bold tabular-nums text-heading">{pct(o.attendance.summary.rate)}</span>
                    </Ring>
                    <p className="text-sm text-ink">{t("attendance.rate.counts", { attended: o.attendance.summary.attended, eligible: o.attendance.summary.eligible })}</p>
                  </div>
                )}
                {o.attendance.rows[0] && (
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-ink-muted">{fmtWeekdayDate(locale, o.attendance.rows[0].date)}</span>
                    <MarkBadge mark={o.attendance.rows[0].status} />
                  </p>
                )}
              </>
            )}
          </Block>
        )}
      </div>
    </Card>
  );
}
