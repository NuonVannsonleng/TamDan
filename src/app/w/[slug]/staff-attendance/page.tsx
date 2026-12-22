import { notFound, redirect } from "next/navigation";
import { CalendarDays, UserRound, UsersRound } from "lucide-react";
import { Alert, buttonClass, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { getStaffSheet, realDate, staffAttendanceCampuses } from "@/server/services/staff-attendance";
import { intlLocale } from "@/lib/i18n";
import { addDays } from "@/lib/dates";
import { fieldCls, fmtDate, hrefWith } from "../students/people-ui";
import { CampusSelect, first } from "./filters";
import { SheetEditor } from "./sheet-editor";

export const metadata = { title: "Staff attendance" };

export default async function StaffAttendancePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const base = `/w/${slug}/staff-attendance`;
  if (!moduleEnabled(ctx, "staffAttendance")) notFound();
  if (!can(ctx, "staffAttendance.manage")) {
    if (ctx.isEmployee) redirect(`${base}/mine`);
    notFound();
  }
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const asked = first(sp.date);
  const date = realDate(asked) && asked <= ctx.today ? asked : ctx.today;
  const campuses = await staffAttendanceCampuses(ctx);
  const campus = campuses.find((c) => c.id === first(sp.campus))?.id ?? "";
  const sheet = await getStaffSheet(ctx, { date, campusId: campus });
  const dayHref = (d: string) => hrefWith(base, { date: d, campus });

  return (
    <>
      <PageHeader
        title={t("workforce.attendance.title")}
        description={t("workforce.attendance.intro")}
        actions={
          <>
            <LinkButton href={hrefWith(`${base}/month`, { month: date.slice(0, 7), campus })} variant="secondary">
              <CalendarDays aria-hidden className="h-4 w-4" />
              {t("workforce.attendance.monthly")}
            </LinkButton>
            {ctx.isEmployee && (
              <LinkButton href={`${base}/mine`} variant="ghost">
                <UserRound aria-hidden className="h-4 w-4" />
                {t("workforce.attendance.mine")}
              </LinkButton>
            )}
          </>
        }
      />
      <form method="get" action={base} className="mb-4 grid gap-3 sm:flex sm:flex-wrap sm:items-end">
        <div>
          <label htmlFor="sa-date" className="mb-1 block text-sm font-medium text-ink">
            {t("common.date")}
          </label>
          <input id="sa-date" key={date} name="date" type="date" max={ctx.today} defaultValue={date} className={fieldCls} />
        </div>
        <CampusSelect campuses={campuses} value={campus} label={t("people.field.campus")} all={t("common.all")} />
        <button type="submit" className={buttonClass("primary")}>
          {t("workforce.attendance.open")}
        </button>
        <nav aria-label={t("workforce.attendance.days")} className="flex gap-2">
          <LinkButton href={dayHref(addDays(date, -1))} variant="secondary" className="flex-1">
            {t("workforce.attendance.dayBefore")}
          </LinkButton>
          {date < ctx.today && (
            <LinkButton href={dayHref(addDays(date, 1))} variant="secondary" className="flex-1">
              {t("workforce.attendance.dayAfter")}
            </LinkButton>
          )}
        </nav>
      </form>
      <h2 className="mb-3 text-lg font-semibold text-ink">{fmtDate(date, locale)}</h2>
      {sheet.nonWorking && (
        <Alert tone="info" className="mb-4">
          {sheet.nonWorking.kind === "holiday" ? t("workforce.attendance.holiday", { name: sheet.nonWorking.name }) : t("workforce.attendance.notWorkingDay")}
        </Alert>
      )}
      {sheet.rows.length === 0 ? (
        <Card>
          <EmptyState icon={UsersRound} title={t("workforce.attendance.empty")} body={t("workforce.attendance.emptyBody")} />
        </Card>
      ) : (
        <SheetEditor key={`${date}:${campus}`} slug={slug} date={date} rows={sheet.rows} />
      )}
    </>
  );
}
