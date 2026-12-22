// Shared presentational helpers for fee plans, scholarships, invoices and learner accounts.
// Server-safe: no hooks. Statuses always pair text with an icon.
import type { ReactNode } from "react";
import { Archive, Ban, CheckCircle2, CircleDashed, CircleDollarSign, Clock, FilePen, Hourglass, ShieldAlert, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, cx, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { formatMoney, formatPercentBp } from "@/lib/money";

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

export function Money({ minor, currency, className }: { minor: number; currency: string; className?: string }) {
  return <span className={cx("whitespace-nowrap tabular-nums", className)}>{formatMoney(minor, currency)}</span>;
}

const INVOICE_STATE: Record<string, { tone: BadgeTone; icon: LucideIcon }> = {
  unpaid: { tone: "warn", icon: CircleDashed },
  partly_paid: { tone: "navy", icon: CircleDollarSign },
  paid: { tone: "ok", icon: CheckCircle2 },
  void: { tone: "neutral", icon: Ban },
};
export function InvoiceStateBadge({ state, overdue, t }: { state: string; overdue?: boolean; t: TFn }) {
  const s = INVOICE_STATE[state] ?? INVOICE_STATE.unpaid;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={s.tone} icon={s.icon}>
        {t(`fees.state.${state}`)}
      </Badge>
      {overdue && (
        <Badge tone="danger" icon={Clock}>
          {t("fees.state.overdue")}
        </Badge>
      )}
    </span>
  );
}

const PLAN_STATUS: Record<string, { tone: BadgeTone; icon: LucideIcon }> = {
  draft: { tone: "warn", icon: FilePen },
  active: { tone: "ok", icon: CheckCircle2 },
  archived: { tone: "neutral", icon: Archive },
};
export function PlanStatusBadge({ status, t }: { status: string; t: TFn }) {
  const s = PLAN_STATUS[status] ?? PLAN_STATUS.draft;
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`fees.planStatus.${status}`)}
    </Badge>
  );
}

const AWARD_STATE: Record<string, { tone: BadgeTone; icon: LucideIcon }> = {
  active: { tone: "ok", icon: CheckCircle2 },
  upcoming: { tone: "navy", icon: Hourglass },
  ended: { tone: "neutral", icon: Ban },
};
export function AwardStateBadge({ state, t }: { state: string; t: TFn }) {
  const s = AWARD_STATE[state] ?? AWARD_STATE.ended;
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`fees.awardState.${state}`)}
    </Badge>
  );
}

export function scholarshipValueText(s: { kind: "percent" | "fixed"; percent_bp: number | null; amount_minor: number | null; currency: string | null }): string {
  return s.kind === "percent" ? formatPercentBp(s.percent_bp ?? 0) : formatMoney(s.amount_minor ?? 0, s.currency ?? "USD");
}

/** Same layout for "no permission" and "module off", like the other workspace areas. */
export function Denied({ title, moduleOn, t }: { title: string; moduleOn: boolean; t: TFn }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState icon={ShieldAlert} title={t(moduleOn ? "fees.denied.title" : "fees.denied.moduleOff")} body={t(moduleOn ? "fees.denied.body" : "fees.denied.moduleOffBody")} />
      </Card>
    </>
  );
}

/** A learner's billing details on one or two lines. */
export function LearnerLine({ student, extra }: { student: { display_name: string; local_name: string | null; student_number: string; campus_name: string }; extra?: ReactNode }) {
  return (
    <span className="block min-w-0">
      <span className="block break-words font-medium text-ink">{student.display_name}</span>
      {student.local_name && (
        <span className="block break-words text-sm text-ink-muted" lang="km">
          {student.local_name}
        </span>
      )}
      <span className="block break-words text-xs text-ink-muted">
        {student.student_number} · {student.campus_name}
        {extra && <> · {extra}</>}
      </span>
    </span>
  );
}

export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
