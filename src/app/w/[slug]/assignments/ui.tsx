// Assignment display helpers (server-safe; pass `t`). Status always pairs text with an icon.
import { CheckCircle2, CircleDashed, Clock, XCircle, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

export type SubStatus = "submitted" | "late" | "missing" | "open";

const STYLE: Record<SubStatus, { Icon: LucideIcon; tone: BadgeTone }> = {
  submitted: { Icon: CheckCircle2, tone: "ok" },
  late: { Icon: Clock, tone: "warn" },
  missing: { Icon: XCircle, tone: "danger" },
  open: { Icon: CircleDashed, tone: "neutral" },
};

export function SubmissionBadge({ status, t }: { status: SubStatus; t: TFn }) {
  const s = STYLE[status];
  return (
    <Badge tone={s.tone} icon={s.Icon}>
      {t(`assignments.status.${status}`)}
    </Badge>
  );
}

export function fmtBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 100) / 10} KB`;
  return `${Math.round(n / 100_000) / 10} MB`;
}
