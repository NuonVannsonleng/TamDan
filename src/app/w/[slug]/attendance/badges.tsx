"use client";
// Attendance status display shared by registers, dashboard, Today and My attendance.
// Every status pairs text with an icon; colour is never the only signal.
import { Ban, Check, CheckCircle2, CircleDashed, Clock, FileCheck2, PencilLine, X, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import { useT } from "@/components/i18n";
import { pct, type MarkKey } from "./rate";

export const MARK_STYLE: Record<MarkKey, { Icon: LucideIcon; tone: BadgeTone; on: string; off: string }> = {
  present: { Icon: Check, tone: "ok", on: "bg-ok-solid text-white border-ok-solid", off: "text-ok border-line hover:border-ok" },
  late: { Icon: Clock, tone: "warn", on: "bg-warn-solid text-white border-warn-solid", off: "text-warn border-line hover:border-warn" },
  absent: { Icon: X, tone: "danger", on: "bg-danger-solid text-white border-danger-solid", off: "text-danger border-line hover:border-danger" },
  excused: { Icon: FileCheck2, tone: "navy", on: "bg-navy-800 text-white border-navy-800", off: "text-heading border-line hover:border-navy-800" },
};

export function MarkBadge({ mark }: { mark: MarkKey | null }) {
  const t = useT();
  if (!mark)
    return (
      <Badge tone="warn" icon={CircleDashed}>
        {t("attendance.status.unmarked")}
      </Badge>
    );
  const s = MARK_STYLE[mark];
  return (
    <Badge tone={s.tone} icon={s.Icon}>
      {t(`attendance.mark.${mark}`)}
    </Badge>
  );
}

export type RegisterState = "notStarted" | "draft" | "submitted" | "cancelled";

export function registerState(sessionStatus: string, registerStatus: string | null): RegisterState {
  if (sessionStatus === "cancelled") return "cancelled";
  if (registerStatus === "submitted") return "submitted";
  if (registerStatus === "draft") return "draft";
  return "notStarted";
}

const STATE_STYLE: Record<RegisterState, { Icon: LucideIcon; tone: BadgeTone }> = {
  notStarted: { Icon: CircleDashed, tone: "neutral" },
  draft: { Icon: PencilLine, tone: "warn" },
  submitted: { Icon: CheckCircle2, tone: "ok" },
  cancelled: { Icon: Ban, tone: "neutral" },
};

export function RegisterBadge({ sessionStatus, registerStatus }: { sessionStatus: string; registerStatus: string | null }) {
  const t = useT();
  const st = registerState(sessionStatus, registerStatus);
  return (
    <Badge tone={STATE_STYLE[st].tone} icon={STATE_STYLE[st].Icon}>
      {t(`attendance.status.${st}`)}
    </Badge>
  );
}

export interface RateLike {
  attended: number;
  eligible: number;
  rate: number | null;
  submittedRegisters?: number;
}

/**
 * Rate with its counts and formula. "No submitted records" before any submission;
 * "No eligible attendance marks" when every submitted mark is excused.
 */
export function RateFigure({ r, compact, showFormula = true }: { r: RateLike; compact?: boolean; showFormula?: boolean }) {
  const t = useT();
  if (r.submittedRegisters === 0) return <p className="text-sm text-ink-muted">{t("attendance.rate.noSubmitted")}</p>;
  if (r.eligible === 0) return <p className="text-sm text-ink-muted">{t("attendance.rate.noEligible")}</p>;
  return (
    <div>
      <p className={compact ? "text-lg font-semibold tabular-nums text-ink" : "text-2xl font-semibold tabular-nums text-ink"}>{pct(r.rate)}</p>
      <p className="text-sm tabular-nums text-ink">{t("attendance.rate.counts", { attended: r.attended, eligible: r.eligible })}</p>
      {showFormula && (
        <p className="mt-1 text-xs text-ink-muted">
          {t("attendance.rate.formula")} · {t("attendance.rate.calc", { attended: r.attended, eligible: r.eligible, rate: pct(r.rate) })}
        </p>
      )}
    </div>
  );
}

export function FormulaNote() {
  const t = useT();
  return (
    <p className="text-xs text-ink-muted">
      {t("attendance.rate.formula")}. {t("attendance.rate.excluded")}
    </p>
  );
}
