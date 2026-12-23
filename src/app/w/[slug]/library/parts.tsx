// Shared pieces of the library screens (server-safe, no hooks).
import Link from "next/link";
import { AlertTriangle, Ban, BookMarked, BookOpenCheck, CalendarClock, CheckCircle2, CircleHelp, ShieldOff, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, cx, type BadgeTone } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import type { CopyState, LoanRow } from "@/server/services/library";
import { fmtDate } from "../attendance/format";

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const pageParam = (v: string | string[] | undefined) => Math.max(1, Number.parseInt(first(v) || "1", 10) || 1);

export function LibraryNotice({ kind, t }: { kind: "off" | "denied"; t: TFn }) {
  return (
    <>
      <PageHeader title={t("library.title")} />
      <Card>
        <EmptyState icon={ShieldOff} title={t(`library.${kind}.title`)} body={t(`library.${kind}.body`)} />
      </Card>
    </>
  );
}

type Tab = "desk" | "catalogue" | "loans" | "holds" | "settings" | "mine";

export function LibraryTabs({ slug, active, mine, t }: { slug: string; active?: Tab; mine: boolean; t: TFn }) {
  const base = `/w/${slug}/library`;
  const tabs: [Tab, string][] = [
    ["desk", base],
    ["catalogue", `${base}/catalogue`],
    ["loans", `${base}/loans`],
    ["holds", `${base}/holds`],
    ["settings", `${base}/settings`],
  ];
  if (mine) tabs.push(["mine", `${base}/mine`]);
  return <PillNav label={t("library.tabs.label")} items={tabs.map(([key, href]) => ({ key, href, label: t(`library.tabs.${key}`) }))} active={active} />;
}

export function PillNav({ label, items, active }: { label: string; items: { key: string; href: string; label: string }[]; active?: string }) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap gap-2">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          aria-current={i.key === active ? "page" : undefined}
          className={cx(
            "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
            i.key === active ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

const COPY: Record<CopyState, { tone: BadgeTone; icon: LucideIcon }> = {
  available: { tone: "ok", icon: CheckCircle2 },
  on_loan: { tone: "navy", icon: BookOpenCheck },
  set_aside: { tone: "brand", icon: BookMarked },
  lost: { tone: "danger", icon: CircleHelp },
  withdrawn: { tone: "neutral", icon: Ban },
};
export function CopyBadge({ state, t }: { state: CopyState; t: TFn }) {
  return (
    <Badge tone={COPY[state].tone} icon={COPY[state].icon}>
      {t(`library.state.${state}`)}
    </Badge>
  );
}

export function DueBadge({ dueOn, daysLate, locale, t }: { dueOn: string; daysLate: number; locale: Locale; t: TFn }) {
  return daysLate > 0 ? (
    <Badge tone="danger" icon={AlertTriangle}>
      {t("library.loan.daysLate", { n: daysLate })}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={CalendarClock}>
      {t("library.loan.due", { date: fmtDate(locale, dueOn) })}
    </Badge>
  );
}

/** Title and author on one line, facts below. */
export function ItemLine({ title, author, facts = [] }: { title: string; author?: string | null; facts?: (string | null | false | undefined)[] }) {
  const shown = facts.filter(Boolean);
  return (
    <div className="min-w-0">
      <p className="break-words font-medium text-ink">
        {title}
        {author && <span className="font-normal text-ink-muted"> · {author}</span>}
      </p>
      {shown.length > 0 && <p className="break-words text-sm text-ink-muted">{shown.join(" · ")}</p>}
    </div>
  );
}

/** Closed loans, newest first. Only for the borrower and library staff. */
export function LoanHistory({ loans, locale, t }: { loans: LoanRow[]; locale: Locale; t: TFn }) {
  if (!loans.length) return <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("library.history.empty")}</p>;
  return (
    <ul className="divide-y divide-line">
      {loans.map((l) => (
        <li key={l.id} className="px-4 py-3 sm:px-5">
          <ItemLine
            title={l.title}
            author={l.author}
            facts={[
              l.code,
              t("library.history.dates", { from: fmtDate(locale, l.loaned_on), to: fmtDate(locale, l.closed_on!) }),
              l.outcome === "lost" && t(l.found ? "library.history.found" : "library.history.lost"),
            ]}
          />
        </li>
      ))}
    </ul>
  );
}
