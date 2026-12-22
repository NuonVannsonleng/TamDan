// Shared presentational helpers for payments, receipts, reconciliation and the fees portal.
// Server-safe: no hooks. Statuses always pair text with an icon.
import Link from "next/link";
import type { ReactNode } from "react";
import { CheckCircle2, ShieldAlert, Undo2 } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, buttonClass, cx } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

export function fmtDateTime(v: Date | string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(v));
}

export function Money({ minor, currency, className }: { minor: number; currency: string; className?: string }) {
  return <span className={cx("whitespace-nowrap tabular-nums", className)}>{formatMoney(minor, currency)}</span>;
}

export function PaymentStateBadge({ reversed, t }: { reversed: boolean; t: TFn }) {
  return reversed ? (
    <Badge tone="danger" icon={Undo2}>
      {t("payments.state.reversed")}
    </Badge>
  ) : (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("payments.state.active")}
    </Badge>
  );
}

/** Same layout for "no permission" and "module off", like the other workspace areas. */
export function Denied({ title, moduleOn, t }: { title: string; moduleOn: boolean; t: TFn }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState
          icon={ShieldAlert}
          title={t(moduleOn ? "payments.denied.title" : "payments.denied.moduleOff")}
          body={t(moduleOn ? "payments.denied.body" : "payments.denied.moduleOffBody")}
        />
      </Card>
    </>
  );
}

/** Label and control for plain GET filter forms. */
export function FilterField({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Pager({ page, hasMore, href, t }: { page: number; hasMore: boolean; href: (page: number) => string; t: TFn }) {
  if (page === 1 && !hasMore) return null;
  return (
    <nav aria-label={t("payments.pages")} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm print:hidden">
      {page > 1 ? (
        <Link href={href(page - 1)} className={buttonClass("secondary")}>
          {t("common.previous")}
        </Link>
      ) : (
        <span />
      )}
      <span>{t("common.page", { page })}</span>
      {hasMore ? (
        <Link href={href(page + 1)} className={buttonClass("secondary")}>
          {t("common.next")}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
