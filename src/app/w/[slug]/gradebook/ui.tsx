// Gradebook display helpers shared by server pages and client editors (no hooks: pass `t`).
// Every status pairs text with an icon; colour is never the only signal.
import { CheckCircle2, CircleDashed, Eye, Send, Undo2, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

export type Status = "draft" | "in_review" | "returned" | "approved" | "published";

const STATUS_STYLE: Record<Status, { Icon: LucideIcon; tone: BadgeTone }> = {
  draft: { Icon: CircleDashed, tone: "neutral" },
  in_review: { Icon: Eye, tone: "navy" },
  returned: { Icon: Undo2, tone: "warn" },
  approved: { Icon: CheckCircle2, tone: "brand" },
  published: { Icon: Send, tone: "ok" },
};

export function StatusBadge({ status, t }: { status: Status; t: TFn }) {
  const s = STATUS_STYLE[status];
  return (
    <Badge tone={s.tone} icon={s.Icon}>
      {t(`gradebook.status.${status}`)}
    </Badge>
  );
}

/** "85%" / "72.5%" / "—". */
export function fmtPct(p: number | null | undefined): string {
  if (p === null || p === undefined) return "—";
  return `${Number.isInteger(p) ? p : p.toFixed(2).replace(/0$/, "")}%`;
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Score display for a result: "42 / 50", or the mark name when not graded. */
export function scoreText(t: TFn, r: { score: number | null; mark: string | null }, max: number): string {
  if (!r.mark) return t("gradebook.result.notEntered");
  if (r.mark !== "graded") return t(`gradebook.mark.${r.mark}`);
  return r.score === null ? t("gradebook.result.notEntered") : `${fmtNum(r.score)} / ${fmtNum(max)}`;
}

export function PassBadge({ passed, t }: { passed: boolean | null; t: TFn }) {
  if (passed === null) return <Badge tone="neutral">{t("gradebook.pass.notSet")}</Badge>;
  return passed ? <Badge tone="ok" icon={CheckCircle2}>{t("gradebook.pass.yes")}</Badge> : <Badge tone="warn" icon={Undo2}>{t("gradebook.pass.no")}</Badge>;
}

export const hasKhmer = (s: string) => /[\u1780-\u17FF]/.test(s);

export function sectionTitle(s: { name: string; course_name: string | null }) {
  return s.course_name && s.course_name !== s.name ? `${s.course_name} · ${s.name}` : s.name;
}
