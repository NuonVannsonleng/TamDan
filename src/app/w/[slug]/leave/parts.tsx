// Shared pieces of the leave and cover screens (server-safe, no hooks).
import Link from "next/link";
import { Ban, CheckCircle2, ChevronLeft, ChevronRight, CircleSlash, Clock, ShieldOff, Undo2, UserRoundCheck, UserRoundX, XCircle, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, buttonClass, cx, type BadgeTone } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import { can, type WorkspaceCtx } from "@/server/access/context";
import type { LeaveBalance, LeaveStatus, LeaveYear } from "@/server/services/leave";
import { fmtDate } from "../attendance/format";

export const dayCount = (t: TFn, n: number) => t(n === 1 ? "leave.days.one" : "leave.days.many", { n });

export const uncoveredText = (t: TFn, n: number) => t(n === 0 ? "leave.uncovered.none" : n === 1 ? "leave.uncovered.one" : "leave.uncovered.many", { n });

/** "23 Dec 2026", "23 Dec 2026 – 28 Dec 2026" or "23 Dec 2026, morning". */
export function leaveDates(t: TFn, locale: Locale, r: { start_date: string; end_date: string; day_part?: string }) {
  if (r.start_date !== r.end_date) return t("leave.range", { from: fmtDate(locale, r.start_date), to: fmtDate(locale, r.end_date) });
  const day = fmtDate(locale, r.start_date);
  return r.day_part && r.day_part !== "full" ? `${day}, ${t(`leave.partShort.${r.day_part}`)}` : day;
}

const STATUS: Record<LeaveStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  pending: { tone: "warn", icon: Clock },
  approved: { tone: "ok", icon: CheckCircle2 },
  declined: { tone: "danger", icon: XCircle },
  withdrawn: { tone: "neutral", icon: Undo2 },
  cancelled: { tone: "neutral", icon: CircleSlash },
};

export function LeaveStatusBadge({ status, t }: { status: LeaveStatus; t: TFn }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`leave.status.${status}`)}
    </Badge>
  );
}

export function UncoveredBadge({ n, t }: { n: number; t: TFn }) {
  return n > 0 ? (
    <Badge tone="danger" icon={UserRoundX}>
      {uncoveredText(t, n)}
    </Badge>
  ) : (
    <Badge tone="ok" icon={UserRoundCheck}>
      {uncoveredText(t, 0)}
    </Badge>
  );
}

export function LeaveModuleOff({ title, t }: { title: string; t: TFn }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState icon={ShieldOff} title={t("leave.moduleOff")} body={t("leave.moduleOffBody")} />
      </Card>
    </>
  );
}

type Tab = "mine" | "queue" | "balances" | "settings" | "cover";

/** Links between the leave pages; only the ones this person can open. */
export function LeaveTabs({ ctx, active, t }: { ctx: WorkspaceCtx; active: Tab; t: TFn }) {
  const base = `/w/${ctx.institution.slug}`;
  const hr = can(ctx, "leave.manage");
  const tabs: [Tab, string, boolean][] = [
    ["mine", `${base}/leave`, ctx.isEmployee],
    ["queue", `${base}/leave/requests`, hr],
    ["cover", `${base}/cover`, can(ctx, "cover.manage")],
    ["balances", `${base}/leave/balances`, hr],
    ["settings", `${base}/leave/settings`, hr],
  ];
  const shown = tabs.filter(([, , ok]) => ok);
  if (shown.length < 2) return null;
  return (
    <nav aria-label={t("leave.tabs.label")} className="mb-4 flex flex-wrap gap-2">
      {shown.map(([k, href]) => (
        <Link
          key={k}
          href={href}
          aria-current={k === active ? "page" : undefined}
          className={cx(
            "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
            k === active ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
          )}
        >
          {t(`leave.tabs.${k}`)}
        </Link>
      ))}
    </nav>
  );
}

export function YearNav({ year, hrefFor, locale, t }: { year: LeaveYear; hrefFor: (y: number) => string; locale: Locale; t: TFn }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2 sm:justify-start">
      <Link href={hrefFor(year.year - 1)} className={buttonClass("secondary", "sm", "min-h-10")} aria-label={t("leave.year.previous")}>
        <ChevronLeft aria-hidden className="h-4 w-4" />
      </Link>
      <p className="text-center text-sm font-medium text-ink">{t("leave.year.label", { from: fmtDate(locale, year.start), to: fmtDate(locale, year.end) })}</p>
      <Link href={hrefFor(year.year + 1)} className={buttonClass("secondary", "sm", "min-h-10")} aria-label={t("leave.year.next")}>
        <ChevronRight aria-hidden className="h-4 w-4" />
      </Link>
    </div>
  );
}

/** One leave type with its figures; "No limit set" when the institution entered no number. */
export function BalanceItem({ b, t }: { b: LeaveBalance; t: TFn }) {
  const figures: [string, string][] = [
    [t("leave.balance.allowance"), b.allowance === null ? t("leave.balance.noLimit") : String(b.allowance)],
    [t("leave.balance.approved"), String(b.approved)],
    [t("leave.balance.pending"), String(b.pending)],
    [t("leave.balance.remaining"), b.remaining === null ? "—" : String(b.remaining)],
  ];
  return (
    <div>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium break-words text-ink">{b.type_name}</span>
        <Badge>{t(b.is_paid ? "leave.paid" : "leave.unpaid")}</Badge>
        {b.personal && <Badge tone="brand">{t("leave.balance.personal")}</Badge>}
        {b.archived && (
          <Badge icon={Ban}>{t("leave.balance.archived")}</Badge>
        )}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        {figures.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-muted">{k}</dt>
            <dd className="font-medium tabular-nums text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
