import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { CalendarCheck, CalendarOff } from "lucide-react";
import { Alert, Card, CardHeader, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { DAYS_AHEAD, DAYS_BACK, hasOwnTimetable, myFeed } from "@/server/services/calendar-feed";
import { fmtDateTime } from "../../attendance/format";
import { FeedPanel } from "../client";
import { IntegrationsOff } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.calendar.title") };
}

/** For every teacher and student: their own address only. Needs no permission. */
export default async function MyCalendarPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!hasOwnTimetable(ctx)) notFound();
  if (!moduleEnabled(ctx, "integrations") || !moduleEnabled(ctx, "academics")) return <IntegrationsOff title={t("integrations.calendar.title")} t={t} />;
  const locale = await getLocale();
  const { active, hasClasses } = await myFeed(ctx);
  const time = (d: Date) => fmtDateTime(locale, d, ctx.institution.timezone);
  const Icon = active ? CalendarCheck : CalendarOff;
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title={t("integrations.calendar.title")} description={t("integrations.calendar.intro")} back={{ href: `/w/${slug}/timetable`, label: t("integrations.calendar.back") }} />
      {!hasClasses && (
        <Alert tone="warning" title={t("integrations.calendar.noClasses")}>
          {t("integrations.calendar.noClassesBody")}
        </Alert>
      )}
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <Icon aria-hidden className={active ? "mt-0.5 h-5 w-5 shrink-0 text-ok" : "mt-0.5 h-5 w-5 shrink-0 text-ink-muted"} />
          <div className="min-w-0 text-sm text-ink-muted">
            <h2 className="text-base font-semibold text-ink">{t(active ? "integrations.calendar.on" : "integrations.calendar.off")}</h2>
            {active ? (
              <>
                <p>{t("integrations.calendar.created", { time: time(active.created_at) })}</p>
                <p>{active.last_used_at ? t("integrations.calendar.lastUsed", { time: time(active.last_used_at) }) : t("integrations.calendar.neverUsed")}</p>
              </>
            ) : (
              <p>{t("integrations.calendar.offBody")}</p>
            )}
          </div>
        </div>
        <FeedPanel slug={slug} active={!!active} requestKey={randomUUID()} />
      </Card>
      <Alert tone="info" title={t("integrations.calendar.keepPrivate")}>
        {t("integrations.calendar.keepPrivateBody")}
      </Alert>
      <Card aria-labelledby="how-title">
        <CardHeader id="how-title" title={t("integrations.calendar.howTitle")} />
        <div className="space-y-3 px-4 py-4 text-sm text-ink sm:px-5">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>{t("integrations.calendar.how1")}</li>
            <li>{t("integrations.calendar.how2")}</li>
            <li>{t("integrations.calendar.how3")}</li>
          </ol>
          <p className="text-ink-muted">{t("integrations.calendar.content", { back: DAYS_BACK, ahead: DAYS_AHEAD })}</p>
        </div>
      </Card>
    </div>
  );
}
