// Shared presentational pieces for progression pages: status badges, number formatting and the
// printable report card and transcript documents. Server-safe (no hooks); the caller passes t.
import type { ReactNode } from "react";
import { Ban, CheckCircle2, CircleDashed, FileCheck2, FilePen, History, XCircle } from "lucide-react";
import { Badge } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import type { ReportCardSnapshot, Transcript } from "@/server/services/progression";
import { reportTd, reportTh } from "../reports/report-parts";

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Number(v).toFixed(2).replace(/\.?0+$/, "")}%`);
export const n2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toFixed(2));
export const credits = (v: number | null | undefined) => (v === null || v === undefined ? "—" : String(Number(v)));

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

export function fmtDateTime(v: Date | string | null | undefined, locale: string, timeZone: string): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(d);
}

export function PassBadge({ passed, t }: { passed: boolean | null; t: TFn }) {
  if (passed === null) return <span className="text-ink-muted">—</span>;
  return passed ? (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("progression.pass.yes")}
    </Badge>
  ) : (
    <Badge tone="danger" icon={XCircle}>
      {t("progression.pass.no")}
    </Badge>
  );
}

export function CardStatusBadge({ status, t }: { status: string; t: TFn }) {
  if (status === "published")
    return (
      <Badge tone="ok" icon={FileCheck2}>
        {t("progression.cardStatus.published")}
      </Badge>
    );
  if (status === "withdrawn")
    return (
      <Badge tone="neutral" icon={Ban}>
        {t("progression.cardStatus.withdrawn")}
      </Badge>
    );
  return (
    <Badge tone="warn" icon={FilePen}>
      {t("progression.cardStatus.draft")}
    </Badge>
  );
}

export function ResultStatusBadge({ status, t }: { status: string; t: TFn }) {
  if (status === "final")
    return (
      <Badge tone="brand" icon={CheckCircle2}>
        {t("progression.resultStatus.final")}
      </Badge>
    );
  if (status === "superseded")
    return (
      <Badge tone="neutral" icon={History}>
        {t("progression.resultStatus.superseded")}
      </Badge>
    );
  return (
    <Badge tone="neutral" icon={Ban}>
      {t("progression.resultStatus.withdrawn")}
    </Badge>
  );
}

export function RunStatusBadge({ status, t }: { status: string; t: TFn }) {
  if (status === "applied")
    return (
      <Badge tone="ok" icon={CheckCircle2}>
        {t("progression.runStatus.applied")}
      </Badge>
    );
  if (status === "cancelled")
    return (
      <Badge tone="neutral" icon={Ban}>
        {t("progression.runStatus.cancelled")}
      </Badge>
    );
  return (
    <Badge tone="warn" icon={CircleDashed}>
      {t("progression.runStatus.draft")}
    </Badge>
  );
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink print:text-xs">
      {items.map(([k, v], i) => (
        <div key={i} className="flex min-w-0 gap-1.5">
          <dt className="text-ink-muted print:text-black">{k}:</dt>
          <dd className="break-words font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The printable report card, drawn only from its stored snapshot. */
export function ReportCardDocument({ snap, status, t, locale }: { snap: ReportCardSnapshot; status: string; t: TFn; locale: string }) {
  const att = snap.attendance;
  return (
    <article aria-labelledby="card-title" className="rounded-2xl border border-line bg-card card-shadow p-4 sm:p-6 print:border-0 print:p-0">
      <header className="mb-4 border-b border-line pb-3 print:border-black">
        <p className="text-sm font-medium text-ink-muted print:text-black">{snap.institution}</p>
        <h1 id="card-title" className="mt-0.5 break-words text-xl font-semibold tracking-tight sm:text-2xl print:text-lg">
          {t("progression.card.title")}: {snap.period.name}
        </h1>
        <Facts
          items={[
            [t("progression.card.learner"), snap.learner.localName ? `${snap.learner.name} (${snap.learner.localName})` : snap.learner.name],
            [t("progression.card.studentNumber"), snap.learner.studentNumber],
            [t("progression.card.period"), `${fmtDate(snap.period.startDate, locale)} – ${fmtDate(snap.period.endDate, locale)}`],
            [t("progression.card.generatedOn"), fmtDate(snap.generatedOn, locale)],
          ]}
        />
        {status !== "published" && (
          <p className="mt-2 text-sm font-semibold uppercase tracking-wide text-warn print:text-black">{status === "withdrawn" ? t("progression.card.withdrawnMark") : t("progression.card.draftMark")}</p>
        )}
      </header>

      <h2 className="mb-2 text-base font-semibold">{t("progression.card.courses")}</h2>
      {snap.lines.length === 0 ? (
        <p className="mb-4 text-sm text-ink-muted">{t("progression.card.noCourses")}</p>
      ) : (
        <div className="mb-4 overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[520px] border-collapse text-sm print:min-w-0">
            <caption className="sr-only">{t("progression.card.courses")}</caption>
            <thead>
              <tr>
                <th scope="col" className={reportTh}>{t("progression.col.course")}</th>
                <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.percent")}</th>
                <th scope="col" className={reportTh}>{t("progression.col.band")}</th>
                <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.points")}</th>
                <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.credits")}</th>
                <th scope="col" className={reportTh}>{t("progression.col.result")}</th>
              </tr>
            </thead>
            <tbody>
              {snap.lines.map((l, i) => (
                <tr key={i}>
                  <th scope="row" className={`${reportTd} break-words text-left font-medium`}>
                    {l.title}
                    {l.source !== "computed" && <span className="ml-1 text-xs font-normal text-ink-muted">({t(`progression.source.${l.source}`)})</span>}
                  </th>
                  <td className={`${reportTd} text-right tabular-nums`}>{pct(l.percent)}</td>
                  <td className={reportTd}>{l.band ?? "—"}</td>
                  <td className={`${reportTd} text-right tabular-nums`}>{n2(l.points)}</td>
                  <td className={`${reportTd} text-right tabular-nums`}>
                    {credits(l.creditsEarned)} / {credits(l.creditsAttempted)}
                  </td>
                  <td className={reportTd}>{l.passed === null ? "—" : l.passed ? t("progression.pass.yes") : t("progression.pass.no")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 print:grid-cols-2">
        <section aria-labelledby="card-summary">
          <h2 id="card-summary" className="mb-1 text-base font-semibold">{t("progression.card.summary")}</h2>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-ink-muted print:text-black">{t("progression.card.gpa")}</dt><dd className="font-semibold tabular-nums">{n2(snap.gpa)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-muted print:text-black">{t("progression.card.creditsEarned")}</dt><dd className="tabular-nums">{credits(snap.creditsEarned)} / {credits(snap.creditsAttempted)}</dd></div>
          </dl>
        </section>
        <section aria-labelledby="card-att">
          <h2 id="card-att" className="mb-1 text-base font-semibold">{t("progression.card.attendance")}</h2>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-ink-muted print:text-black">{t("progression.card.attendanceRate")}</dt><dd className="font-semibold tabular-nums">{pct(att.rate)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-muted print:text-black">{t("progression.card.attendanceCounts")}</dt><dd className="tabular-nums">{t("progression.card.attendanceDetail", { present: att.present, late: att.late, absent: att.absent, excused: att.excused })}</dd></div>
          </dl>
          <p className="mt-1 text-xs text-ink-muted print:text-black">{t("progression.card.attendanceFormula")}</p>
        </section>
      </div>

      {snap.comment && (
        <section aria-labelledby="card-comment" className="mt-4">
          <h2 id="card-comment" className="mb-1 text-base font-semibold">{t("progression.card.comment")}</h2>
          <p className="whitespace-pre-line break-words text-sm">{snap.comment}</p>
        </section>
      )}
      <p className="mt-5 border-t border-line pt-2 text-xs text-ink-muted print:border-black print:text-black">{t("progression.card.footer")}</p>
    </article>
  );
}

/** The printable (unofficial) transcript. */
export function TranscriptDocument({ tr, t, locale }: { tr: Transcript; t: TFn; locale: string }) {
  return (
    <article aria-labelledby="tr-title" className="rounded-2xl border border-line bg-card card-shadow p-4 sm:p-6 print:border-0 print:p-0">
      <header className="mb-4 border-b border-line pb-3 print:border-black">
        <p className="text-sm font-medium text-ink-muted print:text-black">{tr.institution}</p>
        <h1 id="tr-title" className="mt-0.5 break-words text-xl font-semibold tracking-tight sm:text-2xl print:text-lg">
          {t("progression.transcript.title")}
        </h1>
        <p className="mt-1 text-sm font-semibold text-warn print:text-black">{t("progression.transcript.unofficial", { date: fmtDate(tr.generatedOn, locale) })}</p>
        <Facts
          items={[
            [t("progression.card.learner"), tr.learner.localName ? `${tr.learner.name} (${tr.learner.localName})` : tr.learner.name],
            [t("progression.card.studentNumber"), tr.learner.studentNumber],
            [t("progression.transcript.campus"), tr.learner.campus],
            [t("progression.transcript.since"), fmtDate(tr.learner.enrollmentDate, locale)],
            [t("progression.transcript.status"), t(`progression.studentStatus.${tr.learner.status}`)],
          ]}
        />
      </header>

      {tr.periods.length === 0 ? (
        <p className="text-sm text-ink-muted">{t("progression.transcript.empty")}</p>
      ) : (
        tr.periods.map((p, i) => (
          <section key={p.periodId ?? `none-${i}`} aria-labelledby={`tp-${i}`} className="mb-5 break-inside-avoid">
            <h2 id={`tp-${i}`} className="mb-1 text-base font-semibold">
              {p.name ?? t("progression.transcript.noPeriod")}
            </h2>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[520px] border-collapse text-sm print:min-w-0">
                <caption className="sr-only">{p.name ?? t("progression.transcript.noPeriod")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className={reportTh}>{t("progression.col.course")}</th>
                    <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.percent")}</th>
                    <th scope="col" className={reportTh}>{t("progression.col.band")}</th>
                    <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.points")}</th>
                    <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.attempted")}</th>
                    <th scope="col" className={`${reportTh} text-right`}>{t("progression.col.earned")}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.results.map((r) => (
                    <tr key={r.id}>
                      <th scope="row" className={`${reportTd} break-words text-left font-medium`}>
                        {r.title}
                        {r.source !== "computed" && <span className="ml-1 text-xs font-normal text-ink-muted">({t(`progression.source.${r.source}`)})</span>}
                      </th>
                      <td className={`${reportTd} text-right tabular-nums`}>{pct(r.percent)}</td>
                      <td className={reportTd}>{r.band_label ?? "—"}</td>
                      <td className={`${reportTd} text-right tabular-nums`}>{n2(r.grade_points)}</td>
                      <td className={`${reportTd} text-right tabular-nums`}>{credits(r.credits_attempted)}</td>
                      <td className={`${reportTd} text-right tabular-nums`}>{credits(r.credits_earned)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-sm">
              {t("progression.transcript.periodSummary", { gpa: n2(p.gpa), attempted: credits(p.creditsAttempted), earned: credits(p.creditsEarned) })}
            </p>
          </section>
        ))
      )}

      <section aria-labelledby="tr-cum" className="border-t border-line pt-3 print:border-black">
        <h2 id="tr-cum" className="text-base font-semibold">{t("progression.transcript.cumulative")}</h2>
        <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-1.5"><dt className="text-ink-muted print:text-black">{t("progression.card.gpa")}:</dt><dd className="font-semibold tabular-nums">{n2(tr.cumulative.gpa)}</dd></div>
          <div className="flex gap-1.5"><dt className="text-ink-muted print:text-black">{t("progression.col.attempted")}:</dt><dd className="tabular-nums">{credits(tr.cumulative.creditsAttempted)}</dd></div>
          <div className="flex gap-1.5"><dt className="text-ink-muted print:text-black">{t("progression.col.earned")}:</dt><dd className="tabular-nums">{credits(tr.cumulative.creditsEarned)}</dd></div>
        </dl>
      </section>
      <p className="mt-5 text-xs text-ink-muted print:text-black">{t("progression.transcript.footer")}</p>
    </article>
  );
}
