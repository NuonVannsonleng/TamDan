import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, UsersRound } from "lucide-react";
import { buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { staffAttendanceCampuses, staffMonthSummary } from "@/server/services/staff-attendance";
import { fieldCls, hrefWith } from "../../students/people-ui";
import { CampusSelect, first, validMonth } from "../filters";
import { STATUS_KEYS } from "../status";

export const metadata = { title: "Staff attendance by month" };

export default async function StaffMonthPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "staffAttendance") || !can(ctx, "staffAttendance.manage")) notFound();
  const t = await getT();
  const base = `/w/${slug}/staff-attendance`;
  const thisMonth = ctx.today.slice(0, 7);
  const month = validMonth(first(sp.month), thisMonth) ?? thisMonth;
  const campuses = await staffAttendanceCampuses(ctx);
  const campus = campuses.find((c) => c.id === first(sp.campus))?.id ?? "";
  const s = await staffMonthSummary(ctx, { month, campusId: campus });
  const counts = [...STATUS_KEYS.map((k) => ({ key: k, label: t(`workforce.attendance.status.${k}`) })), { key: "unmarked" as const, label: t("workforce.attendance.unmarked") }];

  return (
    <>
      <PageHeader
        title={t("workforce.attendance.monthTitle", { month })}
        description={t("workforce.attendance.monthIntro")}
        back={{ href: base, label: t("workforce.attendance.title") }}
        actions={
          // A plain link: the browser downloads the file.
          <a href={hrefWith(`${base}/export`, { month, campus })} className={buttonClass("secondary")} download>
            <Download aria-hidden className="h-4 w-4" />
            {t("workforce.attendance.export")}
          </a>
        }
      />
      <form method="get" className="mb-4 grid gap-3 sm:flex sm:flex-wrap sm:items-end">
        <div>
          <label htmlFor="sa-month" className="mb-1 block text-sm font-medium text-ink">
            {t("workforce.attendance.month")}
          </label>
          <input id="sa-month" key={month} name="month" type="month" max={thisMonth} defaultValue={month} pattern="\d{4}-\d{2}" placeholder="2026-01" className={fieldCls} />
        </div>
        <CampusSelect campuses={campuses} value={campus} label={t("people.field.campus")} all={t("common.all")} />
        <button type="submit" className={buttonClass("primary")}>
          {t("workforce.attendance.show")}
        </button>
      </form>
      <Card>
        {s.rows.length === 0 ? (
          <EmptyState icon={UsersRound} title={t("workforce.attendance.empty")} body={t("workforce.attendance.emptyBody")} />
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {s.rows.map((r) => (
                <li key={r.personId}>
                  <Link href={`${base}/${r.personId}?month=${month}`} className="block px-4 py-3 hover:bg-surface-2">
                    <span className="block break-words font-medium text-brand-800">{r.displayName}</span>
                    <span className="block text-xs text-ink-muted">
                      {r.employeeNumber} · {r.jobTitle}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums">
                      {counts
                        .filter((c) => r[c.key] > 0)
                        .map((c) => (
                          <span key={c.key} className={c.key === "unmarked" ? "text-warn" : undefined}>
                            {c.label} <strong>{r[c.key]}</strong>
                          </span>
                        ))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table caption={t("workforce.attendance.monthTitle", { month })}>
                <thead>
                  <tr>
                    <Th>{t("people.field.displayName")}</Th>
                    {counts.map((c) => (
                      <Th key={c.key} className="text-right">
                        {c.label}
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={r.personId} className="hover:bg-surface">
                      <Td>
                        <Link href={`${base}/${r.personId}?month=${month}`} className="font-medium text-brand-800 hover:underline">
                          {r.displayName}
                        </Link>
                        <p className="text-xs text-ink-muted">
                          {r.employeeNumber} · {r.jobTitle}
                        </p>
                      </Td>
                      {counts.map((c) => (
                        <Td key={c.key} className={`text-right tabular-nums ${c.key === "unmarked" && r.unmarked ? "text-warn" : ""}`}>
                          {r[c.key]}
                        </Td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
