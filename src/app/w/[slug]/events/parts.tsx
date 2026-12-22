// Shared pieces of the event pages. Server-safe: no hooks. Statuses pair text with an icon.
import Link from "next/link";
import { Ban, CalendarCheck, CheckCircle2, Clock, FilePen, Hourglass, ShieldAlert, Ticket, UserRoundPlus } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import type { EventSummary } from "@/server/services/events";
import type { Locale, TFn } from "@/lib/i18n";
import { hhmm } from "@/lib/dates";
import { fmtDate, fmtWeekdayDate } from "../attendance/format";

export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export type SP = Promise<Record<string, string | string[] | undefined>>;

type When = Pick<EventSummary, "start_date" | "start_time" | "end_date" | "end_time">;

/** "Mon, 28 Dec · 09:00–11:00", or both dates when it lasts more than a day. */
export function whenText(e: When, locale: Locale, style: "short" | "long" = "short"): string {
  const day = (d: string) => (style === "long" ? fmtDate(locale, d, "full") : `${fmtWeekdayDate(locale, d)} ${d.slice(0, 4)}`);
  const from = hhmm(e.start_time);
  const to = hhmm(e.end_time);
  if (e.start_date === e.end_date) return [day(e.start_date), to ? `${from}–${to}` : from].filter(Boolean).join(" · ");
  return `${[day(e.start_date), from].filter(Boolean).join(" · ")} – ${[day(e.end_date), to].filter(Boolean).join(" · ")}`;
}

export function EventStatusBadge({ e, today, t }: { e: Pick<EventSummary, "status" | "end_date">; today: string; t: TFn }) {
  if (e.status === "cancelled")
    return (
      <Badge tone="danger" icon={Ban}>
        {t("events.status.cancelled")}
      </Badge>
    );
  if (e.status === "draft")
    return (
      <Badge tone="warn" icon={FilePen}>
        {t("events.status.draft")}
      </Badge>
    );
  return e.end_date < today ? (
    <Badge icon={Clock}>{t("events.status.over")}</Badge>
  ) : (
    <Badge tone="ok" icon={CalendarCheck}>
      {t("events.status.published")}
    </Badge>
  );
}

export function RegistrationBadge({ status, t }: { status: "registered" | "waitlisted" | "cancelled"; t: TFn }) {
  const s = { registered: { tone: "ok", icon: CheckCircle2 }, waitlisted: { tone: "warn", icon: Hourglass }, cancelled: { tone: "neutral", icon: Ban } } as const;
  return (
    <Badge tone={s[status].tone} icon={s[status].icon}>
      {t(`events.reg.${status}`)}
    </Badge>
  );
}

/** What someone reading the list needs to know about places. Never a count of who registered. */
export function PlacesBadge({ e, t }: { e: Pick<EventSummary, "registration" | "free_places" | "status">; t: TFn }) {
  if (e.registration !== "open" || e.status !== "published") return null;
  if (e.free_places === null)
    return (
      <Badge tone="navy" icon={UserRoundPlus}>
        {t("events.places.open")}
      </Badge>
    );
  return (
    <Badge tone={e.free_places ? "navy" : "warn"} icon={Ticket}>
      {e.free_places === 0 ? t("events.places.full") : e.free_places === 1 ? t("events.places.one") : t("events.places.free", { n: e.free_places })}
    </Badge>
  );
}

export function EventsOff({ t }: { t: TFn }) {
  return (
    <>
      <PageHeader title={t("events.title")} />
      <Card>
        <EmptyState icon={ShieldAlert} title={t("events.off.title")} body={t("events.off.body")} />
      </Card>
    </>
  );
}

export function Pager({ page, pages, total, href, t }: { page: number; pages: number; total: number; href: (page: number) => string; t: TFn }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={t("events.list.pages")} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm">
      {page > 1 ? (
        <Link href={href(page - 1)} className={buttonClass("secondary")}>
          {t("common.previous")}
        </Link>
      ) : (
        <span />
      )}
      <span>{t("events.list.pageOf", { page, pages, count: total })}</span>
      {page < pages ? (
        <Link href={href(page + 1)} className={buttonClass("secondary")}>
          {t("common.next")}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
