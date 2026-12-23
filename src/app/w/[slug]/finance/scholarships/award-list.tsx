// Awards with their dates and reasons, for finance staff. Used on the scholarships page and on a
// learner's account.
import Link from "next/link";
import { addDays } from "@/lib/dates";
import type { TFn } from "@/lib/i18n";
import type { AwardRow } from "@/server/services/fees";
import { AwardStateBadge, fmtDate, scholarshipValueText } from "../invoices/ui";
import { EndAwardForm } from "./client";

export function AwardList({ awards, slug, today, canManage, showLearner, t, locale }: { awards: AwardRow[]; slug: string; today: string; canManage: boolean; showLearner?: boolean; t: TFn; locale: string }) {
  return (
    <ul className="divide-y divide-line">
      {awards.map((a) => (
        <li key={a.id} className="px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 basis-52 text-sm">
              {showLearner && (
                <Link href={`/w/${slug}/finance/students/${a.person_id}`} className="block min-h-10 break-words py-2 text-base font-medium text-brand-800 hover:underline">
                  {a.student_name} <span className="text-xs font-normal text-ink-muted">{a.student_number}</span>
                </Link>
              )}
              <p className="break-words font-medium text-ink">
                {a.scholarship_name} · <span className="tabular-nums">{scholarshipValueText(a)}</span>
              </p>
              <p className="text-ink-muted">
                {a.end_date ? t("fees.scholarship.fromTo", { from: fmtDate(a.start_date, locale), to: fmtDate(a.end_date, locale) }) : t("fees.scholarship.from", { from: fmtDate(a.start_date, locale) })}
              </p>
              <p className="break-words text-ink-muted">
                {t("fees.reason")}: {a.reason}
                {a.awarded_by_name && ` (${a.awarded_by_name})`}
              </p>
              {a.end_reason && (
                <p className="break-words text-ink-muted">
                  {t("fees.scholarship.endReason")}: {a.end_reason}
                </p>
              )}
            </div>
            <AwardStateBadge state={a.state} t={t} />
          </div>
          {canManage && a.end_date === null && (
            <details className="mt-1">
              <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-brand-800">{t("fees.scholarship.end")}</summary>
              <div className="mt-1 max-w-md rounded-lg border border-line p-3">
                <EndAwardForm slug={slug} awardId={a.id} defaultDate={a.start_date > today ? addDays(a.start_date, -1) : today} />
              </div>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
