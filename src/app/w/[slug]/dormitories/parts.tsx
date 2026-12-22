// Shared pieces of the dormitory screens (server-safe, no hooks).
import { AlertTriangle, BedDouble, BedSingle, CircleSlash, Hourglass, LogOut, type LucideIcon } from "lucide-react";
import { Badge, LinkButton, type BadgeTone } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import type { BedCount, StayRow, StayStatus } from "@/server/services/dormitories";
import { NotAvailable, PageTabs, period } from "../transport/parts";

export const DormitoriesOff = ({ t, title }: { t: TFn; title: string }) => <NotAvailable title={title} heading={t("dormitories.moduleOff")} body={t("dormitories.moduleOffBody")} />;

export function DormitoryTabs({ slug, active, t }: { slug: string; active: "overview" | "stays" | "assign"; t: TFn }) {
  const base = `/w/${slug}/dormitories`;
  const href = { overview: base, stays: `${base}/stays`, assign: `${base}/assign` };
  return <PageTabs label={t("dormitories.tabs.label")} active={active} tabs={(["overview", "stays", "assign"] as const).map((key) => ({ key, href: href[key], label: t(`dormitories.tabs.${key}`) }))} />;
}

const STATUS: Record<StayStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  reserved: { tone: "navy", icon: Hourglass },
  checked_in: { tone: "ok", icon: BedDouble },
  checked_out: { tone: "neutral", icon: LogOut },
  cancelled: { tone: "neutral", icon: CircleSlash },
};
export const StatusBadge = ({ status, t }: { status: StayStatus; t: TFn }) => (
  <Badge tone={STATUS[status].tone} icon={STATUS[status].icon}>
    {t(`dormitories.stay.status.${status}`)}
  </Badge>
);
export function StayBadges({ s, t }: { s: StayRow; t: TFn }) {
  return (
    <>
      <StatusBadge status={s.status} t={t} />
      {(["overstay", "late", "lapsed", "inactive"] as const)
        .filter((k) => s[k])
        .map((k) => (
          <Badge key={k} tone="warn" icon={AlertTriangle}>
            {t(`dormitories.stay.${k}`)}
          </Badge>
        ))}
    </>
  );
}

/** Free beds in words, with a warning when more people than beds are placed. */
export function FreeBadge({ b, t }: { b: BedCount; t: TFn }) {
  if (b.in_use + b.reserved > b.beds)
    return (
      <Badge tone="warn" icon={AlertTriangle}>
        {t("dormitories.beds.over")}
      </Badge>
    );
  return (
    <Badge tone={b.free ? "ok" : "neutral"} icon={b.free ? BedSingle : BedDouble}>
      {b.free ? t("dormitories.beds.freeOf", { free: b.free, beds: b.beds }) : t("dormitories.beds.full")}
    </Badge>
  );
}

export const bedText = (t: TFn, b: BedCount) => (["in_use", "reserved", "free"] as const).map((k) => `${t(`dormitories.beds.${k}`)}: ${b[k]}`).join(" · ");

export function StayLine({ s, t, locale, showRoom = true }: { s: StayRow; t: TFn; locale: Locale; showRoom?: boolean }) {
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium break-words text-ink">
          {s.display_name}
          {s.local_name && s.local_name !== s.display_name ? ` · ${s.local_name}` : ""}
        </span>
        <StayBadges s={s} t={t} />
      </p>
      <p className="break-words text-ink-muted">{[s.number, s.class_name].filter(Boolean).join(" · ")}</p>
      <p className="break-words text-ink">{[showRoom && `${s.dormitory_name}, ${s.room_name}`, stayPeriod(t, locale, s)].filter(Boolean).join(" · ")}</p>
      {s.close_reason && <p className="break-words text-ink-muted">{s.close_reason}</p>}
    </div>
  );
}

/** Actual dates once someone has left, planned dates before that. */
export const stayPeriod = (t: TFn, locale: Locale, s: { start_date: string; end_date: string | null; checked_in_on: string | null; checked_out_on: string | null }) =>
  period(t, locale, "dormitories.stay", s.checked_in_on ?? s.start_date, s.checked_out_on ?? s.end_date);

export function StayList({ rows, slug, t, locale, showRoom }: { rows: StayRow[]; slug: string; t: TFn; locale: Locale; showRoom?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <StayLine s={s} t={t} locale={locale} showRoom={showRoom} />
          <LinkButton href={`/w/${slug}/dormitories/stays/${s.id}`} variant="secondary" size="sm" className="min-h-10">
            {t("dormitories.attention.open")}
            <span className="sr-only">: {s.display_name}</span>
          </LinkButton>
        </li>
      ))}
    </ul>
  );
}
