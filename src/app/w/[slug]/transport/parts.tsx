// Shared pieces of the transport and dormitory screens (server-safe, no hooks).
import Link from "next/link";
import { AlertTriangle, ArrowLeftRight, Ban, Bus, CheckCircle2, CircleSlash, Clock, Hourglass, House, School, ShieldOff, type LucideIcon } from "lucide-react";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader, cx, type BadgeTone } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import type { Direction, Directions, RiderRow, RouteClash, TripStatus } from "@/server/services/transport";
import { fmtDate } from "../attendance/format";

export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export const pageParam = (v: string | string[] | undefined) => Math.max(1, Number.parseInt(firstParam(v) ?? "", 10) || 1);
export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function NotAvailable({ title, heading, body, icon = ShieldOff }: { title: string; heading: string; body: string; icon?: LucideIcon }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState icon={icon} title={heading} body={body} />
      </Card>
    </>
  );
}
export const TransportOff = ({ t, title }: { t: TFn; title: string }) => <NotAvailable title={title} heading={t("transport.moduleOff")} body={t("transport.moduleOffBody")} />;

/** Links between the pages of one service. */
export function PageTabs({ label, tabs, active }: { label: string; tabs: { key: string; href: string; label: string }[]; active: string }) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap gap-2">
      {tabs.map((x) => (
        <Link
          key={x.key}
          href={x.href}
          aria-current={x.key === active ? "page" : undefined}
          className={cx(
            "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
            x.key === active ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
          )}
        >
          {x.label}
        </Link>
      ))}
    </nav>
  );
}

export function TransportTabs({ slug, active, t }: { slug: string; active: "routes" | "riders" | "vehicles" | "trips"; t: TFn }) {
  const base = `/w/${slug}/transport`;
  const href = { routes: base, riders: `${base}/riders`, vehicles: `${base}/vehicles`, trips: `${base}/trips` };
  return <PageTabs label={t("transport.tabs.label")} active={active} tabs={(["routes", "riders", "vehicles", "trips"] as const).map((key) => ({ key, href: href[key], label: t(`transport.tabs.${key}`) }))} />;
}

export function Pager({ page, total, size, href, label, text }: { page: number; total: number; size: number; href: (page: number) => string; label: string; text: (page: number, pages: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages < 2 && page === 1) return null;
  return (
    <nav aria-label={label} className="mt-4 flex flex-wrap items-center gap-3">
      {page > 1 && (
        <LinkButton href={href(page - 1)} variant="secondary" size="sm" className="min-h-10" aria-label={text(page - 1, pages)}>
          ←
        </LinkButton>
      )}
      <span className="text-sm text-ink-muted">{text(page, pages)}</span>
      {page < pages && (
        <LinkButton href={href(page + 1)} variant="secondary" size="sm" className="min-h-10" aria-label={text(page + 1, pages)}>
          →
        </LinkButton>
      )}
    </nav>
  );
}

/** Build a link that keeps the filters which are set. */
export function withQuery(base: string, q: Record<string, string | number | undefined>) {
  const s = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]]))).toString();
  return s ? `${base}?${s}` : base;
}

const DIR_ICON: Record<Directions, LucideIcon> = { to_school: School, home: House, both: ArrowLeftRight };
export const DirectionBadge = ({ d, t }: { d: Directions; t: TFn }) => (
  <Badge tone="navy" icon={DIR_ICON[d]}>
    {t(`transport.direction.${d}`)}
  </Badge>
);

const TRIP: Record<TripStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  not_started: { tone: "neutral", icon: Clock },
  open: { tone: "brand", icon: Bus },
  completed: { tone: "ok", icon: CheckCircle2 },
  cancelled: { tone: "danger", icon: Ban },
};
export const TripBadge = ({ status, t }: { status: TripStatus; t: TFn }) => (
  <Badge tone={TRIP[status].tone} icon={TRIP[status].icon}>
    {t(`transport.trip.status.${status}`)}
  </Badge>
);

const RIDER: Record<RiderRow["state"], { tone: BadgeTone; icon: LucideIcon }> = {
  current: { tone: "ok", icon: CheckCircle2 },
  upcoming: { tone: "navy", icon: Hourglass },
  ended: { tone: "neutral", icon: Clock },
  cancelled: { tone: "neutral", icon: CircleSlash },
};
export function RiderBadges({ r, t }: { r: RiderRow; t: TFn }) {
  return (
    <>
      <Badge tone={RIDER[r.state].tone} icon={RIDER[r.state].icon}>
        {t(`transport.rider.badge.${r.state}`)}
      </Badge>
      {r.inactive && (
        <Badge tone="warn" icon={AlertTriangle}>
          {t("transport.rider.inactive")}
        </Badge>
      )}
    </>
  );
}

export const period = (t: TFn, locale: Locale, key: "transport.rider" | "dormitories.stay", start: string, end: string | null) =>
  end ? t(`${key}.period`, { start: fmtDate(locale, start), end: fmtDate(locale, end) }) : t(`${key}.since`, { start: fmtDate(locale, start) });

/** "Pick-up 06:30 · Drop-off 17:10" for the directions a person rides. */
export function stopTimes(t: TFn, s: { pickup_time: string | null; dropoff_time: string | null }, d: Directions = "both") {
  const part = (dir: Direction, key: string, time: string | null) => (d === "both" || d === dir ? [`${t(key)}: ${time ?? t("transport.route.noTime")}`] : []);
  return [...part("to_school", "transport.mine.pickup", s.pickup_time), ...part("home", "transport.mine.dropoff", s.dropoff_time)].join(" · ");
}

export function RiderLine({ r, t, locale, showRoute = true }: { r: RiderRow; t: TFn; locale: Locale; showRoute?: boolean }) {
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium break-words text-ink">
          {r.display_name}
          {r.local_name && r.local_name !== r.display_name ? ` · ${r.local_name}` : ""}
        </span>
        <RiderBadges r={r} t={t} />
      </p>
      <p className="break-words text-ink-muted">{[r.number, r.class_name].filter(Boolean).join(" · ")}</p>
      <p className="break-words text-ink">{[showRoute && r.route_name, r.stop_name, t(`transport.direction.${r.directions}`), period(t, locale, "transport.rider", r.start_date, r.end_date)].filter(Boolean).join(" · ")}</p>
      {r.end_reason && <p className="break-words text-ink-muted">{r.end_reason}</p>}
    </div>
  );
}

export function ClashAlert({ clashes, t }: { clashes: RouteClash[]; t: TFn }) {
  if (!clashes.length) return null;
  return (
    <Alert tone="warning" title={t("transport.clash.title")} className="mb-4">
      <ul className="list-disc space-y-1 pl-4">
        {clashes.map((c, i) => (
          <li key={i}>{t(`transport.clash.${c.kind}`, { who: c.who, route: c.route ?? t("transport.clash.otherRoute"), start: c.start, end: c.end })}</li>
        ))}
      </ul>
      <p className="mt-1">{t("transport.clash.hint")}</p>
    </Alert>
  );
}

/** One line of a "needs attention" list with its link. */
export function AttentionItem({ title, text, href, link }: { title?: string; text: string; href: string; link: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2">
        <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
        <span className="min-w-0 break-words text-ink">
          {title && <span className="font-medium">{title}. </span>}
          {text}
        </span>
      </span>
      <LinkButton href={href} variant="secondary" size="sm" className="min-h-10">
        {link}
        {title && <span className="sr-only">: {title}</span>}
      </LinkButton>
    </li>
  );
}
