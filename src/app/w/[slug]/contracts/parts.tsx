// Contract display helpers. Server-safe: no hooks.
import { Ban, CalendarClock, CheckCircle2, History, PencilLine, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import type { ContractPhase, ContractRow } from "@/server/services/contracts";
import { fmtDate } from "../students/people-ui";

const PHASE: Record<ContractPhase, { tone: BadgeTone; icon: LucideIcon }> = {
  draft: { tone: "warn", icon: PencilLine },
  upcoming: { tone: "navy", icon: CalendarClock },
  current: { tone: "ok", icon: CheckCircle2 },
  ended: { tone: "neutral", icon: History },
  cancelled: { tone: "neutral", icon: Ban },
};

export function PhaseBadge({ phase, t }: { phase: ContractPhase; t: TFn }) {
  return (
    <Badge tone={PHASE[phase].tone} icon={PHASE[phase].icon}>
      {t(`workforce.contracts.phase.${phase}`)}
    </Badge>
  );
}

type Pay = Pick<ContractRow, "pay_basis" | "pay_amount_minor" | "currency">;
/** "USD 500.00 per month", or "Unpaid". */
export const payText = (t: TFn, c: Pay) =>
  c.pay_basis === "none" || c.pay_amount_minor === null ? t("workforce.contracts.unpaid") : t(`workforce.contracts.pay.${c.pay_basis}`, { amount: formatMoney(c.pay_amount_minor, c.currency) });

export const datesText = (t: TFn, c: Pick<ContractRow, "start_date" | "end_date">, locale: string) =>
  c.end_date
    ? t("workforce.contracts.range", { from: fmtDate(c.start_date, locale), to: fmtDate(c.end_date, locale) })
    : t("workforce.contracts.from", { from: fmtDate(c.start_date, locale) });

/** "40.00" → "40", "37.50" → "37.5" */
export const hoursText = (h: string | null) => (h === null ? null : h.replace(/\.?0+$/, ""));
