import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldAlert, Users } from "lucide-react";
import { Alert, Card, EmptyState, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { classList } from "@/server/services/reports";
import { isIsoDate } from "@/lib/dates";
import { ReportActions, ReportHeading, reportTd, reportTh } from "../../report-parts";

export const metadata = { title: "Class list" };

export default async function ClassListPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; sectionId: string }>;
  searchParams: Promise<{ date?: string; sensitive?: string }>;
}) {
  const { slug, sectionId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const date = sp.date || ctx.today;
  const wantSensitive = sp.sensitive === "1" && can(ctx, "students.sensitive");

  let list: Awaited<ReturnType<typeof classList>>;
  try {
    list = await classList(ctx, sectionId, { date, includeSensitive: wantSensitive });
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    if (e instanceof AppError && e.code === "validation") {
      return (
        <>
          <Alert tone="error" className="mb-4">
            {t("reports.error.badFilters")}
          </Alert>
          <Link href={`/w/${slug}/reports/class-list/${encodeURIComponent(sectionId)}`} className={buttonClass("secondary")}>
            {t("reports.filters.reset")}
          </Link>
        </>
      );
    }
    throw e;
  }

  const sensitive = list.columns.length > 5;
  const showSensitiveOption = can(ctx, "students.sensitive") && can(ctx, "students.view") && inCampusScope(ctx, "students.sensitive", list.section.campus_id);
  const canExport = can(ctx, "reports.export") && inCampusScope(ctx, "reports.export", list.section.campus_id);
  const back = can(ctx, "reports.view") || ctx.teachingSectionIds.length ? { href: `/w/${slug}/reports`, label: t("reports.classList.back") } : { href: `/w/${slug}`, label: t("reports.classList.backTeacher") };
  const qs = new URLSearchParams({ date: list.date, ...(sensitive ? { sensitive: "1" } : {}) }).toString();
  const s = list.section;

  return (
    <>
      <Link href={back.href} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline print:hidden">
        ← {back.label}
      </Link>

      <Card className="mb-5 print:hidden">
        <form method="get" className="flex flex-wrap items-end gap-4 p-4 sm:p-5">
          <div className="min-w-0">
            <label htmlFor="cl-date" className="mb-1 block text-sm font-medium text-ink">
              {t("reports.filters.date")}
            </label>
            <input id="cl-date" name="date" type="date" required defaultValue={isIsoDate(list.date) ? list.date : ""} className={inputClass} />
          </div>
          {showSensitiveOption && (
            <div className="flex min-h-11 items-start gap-3">
              <input id="cl-sensitive" name="sensitive" value="1" type="checkbox" defaultChecked={sensitive} aria-describedby="cl-sensitive-hint" className="mt-1 h-5 w-5 accent-brand-700" />
              <div className="max-w-sm">
                <label htmlFor="cl-sensitive" className="text-sm font-medium text-ink">
                  {t("reports.classList.includeSensitive")}
                </label>
                <p id="cl-sensitive-hint" className="text-xs text-ink-muted">
                  {t("reports.classList.includeSensitiveHint")}
                </p>
              </div>
            </div>
          )}
          <button type="submit" className={buttonClass("primary")}>
            {t("reports.filters.apply")}
          </button>
        </form>
      </Card>

      <article aria-labelledby="report-title">
        <ReportHeading
          institution={list.meta.institution}
          title={`${t("reports.classList.title")}: ${s.name}`}
          facts={[
            [t("reports.meta.date"), list.date],
            [t("reports.classList.campus"), s.campus_name],
            ...(s.course_name ? ([[t("reports.classList.course"), s.course_name]] as [string, string][]) : []),
            ...(s.period_name ? ([[t("reports.classList.period"), s.period_name]] as [string, string][]) : []),
            [t("reports.meta.sensitive"), sensitive ? t("reports.meta.included") : t("reports.meta.excluded")],
            [t("reports.classList.learnersLabel"), String(list.rows.length)],
          ]}
          generated={t("reports.meta.generated", { time: list.meta.generatedAt })}
          timezone={t("reports.meta.timezone", { tz: list.meta.timezone })}
        />
        <ReportActions
          exportHref={`/api/w/${slug}/exports/class-list/${s.id}?${qs}`}
          exportLabel={t("reports.actions.exportCsv")}
          canExport={canExport}
          exportHint={t("reports.actions.exportHint")}
          noExport={t("reports.actions.noExport")}
        />
        {sensitive && (
          <Alert tone="warning" className="mb-3 print:border-black print:text-black">
            <span className="inline-flex items-start gap-1.5">
              <ShieldAlert aria-hidden className="hidden h-4 w-4 print:inline" />
              {t("reports.classList.sensitiveWarning")}
            </span>
          </Alert>
        )}

        {list.rows.length === 0 ? (
          <Card>
            <EmptyState icon={Users} title={t("reports.classList.empty")} body={t("reports.classList.emptyBody")} />
          </Card>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-card card-shadow print:overflow-visible print:rounded-none print:border-0">
            <table className="w-full min-w-[600px] border-collapse text-sm print:min-w-0">
              <caption className="sr-only">{t("reports.classList.tableCaption")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={`${reportTh} w-10 text-right`}>
                    {t("reports.classList.col.num")}
                  </th>
                  {list.columns.map((c) => (
                    <th key={c} scope="col" className={reportTh}>
                      {t(`reports.classList.col.${c}`)}
                    </th>
                  ))}
                  <th scope="col" className={`${reportTh} hidden w-32 print:table-cell`}>
                    {t("reports.classList.signature")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((row, i) => (
                  <tr key={i}>
                    <td className={`${reportTd} text-right tabular-nums text-ink-muted print:text-black`}>{i + 1}</td>
                    {row.map((v, j) =>
                      list.columns[j] === "display_name" ? (
                        <th key={j} scope="row" className={`${reportTd} break-words text-left font-medium`}>
                          {v}
                        </th>
                      ) : (
                        <td key={j} className={`${reportTd} break-words`}>
                          {list.columns[j] === "status" && v ? t(`reports.status.${v}`) : v || "—"}
                        </td>
                      ),
                    )}
                    <td className={`${reportTd} hidden print:table-cell`} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </>
  );
}
