// One employee's month, read-only: used by managers and by the employee for their own record.
import { notFound } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, Stat } from "@/components/ui";
import type { WorkspaceCtx } from "@/server/access/context";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { staffPersonMonth } from "@/server/services/staff-attendance";
import { intlLocale } from "@/lib/i18n";
import { addDays } from "@/lib/dates";
import { fmtDate, fmtDateTime } from "../students/people-ui";
import { first, validMonth } from "./filters";
import { STATUS_KEYS, StaffStatusBadge, timesText } from "./status";

export async function PersonMonth({ ctx, personId, month: asked, path, own }: { ctx: WorkspaceCtx; personId: string; month: string | string[] | undefined; path: string; own?: boolean }) {
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const thisMonth = ctx.today.slice(0, 7);
  const month = validMonth(first(asked), thisMonth) ?? thisMonth;
  const m = await staffPersonMonth(ctx, personId, month).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const before = addDays(m.from, -1).slice(0, 7);
  const after = addDays(m.to, 1).slice(0, 7);
  return (
    <>
      <PageHeader
        title={own ? t("workforce.attendance.mine") : m.person.displayName}
        description={own ? t("workforce.attendance.mineIntro") : `${m.person.employeeNumber} · ${m.person.jobTitle}`}
        back={own ? undefined : { href: `/w/${ctx.institution.slug}/staff-attendance/month?month=${month}`, label: t("workforce.attendance.monthly") }}
      />
      <nav aria-label={t("workforce.attendance.month")} className="mb-4 flex items-center gap-2">
        <LinkButton href={`${path}?month=${before}`} variant="secondary" size="sm" className="min-h-10" aria-label={t("workforce.attendance.goMonth", { month: before })}>
          ← {before}
        </LinkButton>
        <h2 className="px-2 text-base font-semibold tabular-nums">{month}</h2>
        {after <= thisMonth && (
          <LinkButton href={`${path}?month=${after}`} variant="secondary" size="sm" className="min-h-10" aria-label={t("workforce.attendance.goMonth", { month: after })}>
            {after} →
          </LinkButton>
        )}
      </nav>
      <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {STATUS_KEYS.map((k) => (
          <Stat key={k} label={t(`workforce.attendance.status.${k}`)} value={m.person[k]} />
        ))}
        <Stat label={t("workforce.attendance.unmarked")} value={m.person.unmarked} />
      </div>
      <p className="mb-5 text-xs text-ink-muted">{t("workforce.attendance.unmarkedHint")}</p>
      <Card>
        {m.days.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("workforce.attendance.noDays")} />
        ) : (
          <ul className="divide-y divide-line">
            {m.days.map((d) => (
              <li key={d.date} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="min-w-28 font-medium">{fmtDate(d.date, locale)}</p>
                  <StaffStatusBadge status={d.status} t={t} />
                  {timesText(d) && <p className="text-sm tabular-nums">{timesText(d)}</p>}
                </div>
                {d.note && <p className="mt-1 break-words text-sm text-ink-muted">{d.note}</p>}
                {d.changes.length > 0 && (
                  <details className="mt-1">
                    <summary className="flex min-h-10 cursor-pointer items-center text-sm text-brand-700">{t("workforce.attendance.corrected", { count: d.changes.length })}</summary>
                    <ol className="space-y-2 border-l-2 border-line pl-3 text-sm">
                      {d.changes.map((c, i) => (
                        <li key={i}>
                          <p>
                            {t(`workforce.attendance.status.${c.from.status}`)} {timesText(c.from)} → <strong>{t(`workforce.attendance.status.${c.to.status}`)}</strong> {timesText(c.to)}
                          </p>
                          {(c.from.note ?? "") !== (c.to.note ?? "") && (
                            <p className="break-words text-ink-muted">
                              {t("workforce.attendance.note")}: {c.from.note || "—"} → {c.to.note || "—"}
                            </p>
                          )}
                          <p className="break-words text-ink-muted">
                            {t("workforce.attendance.reasonGiven", { reason: c.reason })} · {fmtDateTime(c.at, locale, ctx.institution.timezone)}
                            {c.by && ` · ${c.by}`}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
