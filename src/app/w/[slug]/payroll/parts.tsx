// Payroll display helpers. Server-safe: no hooks.
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { AlertTriangle, Ban, CheckCircle2, Hourglass, Info, PencilLine, ShieldAlert, type LucideIcon } from "lucide-react";
import { Alert, Badge, Card, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { can, moduleEnabled, type WorkspaceCtx } from "@/server/access/context";
import type { LineFlag, RunStatus } from "@/server/services/payroll";

const RUN: Record<RunStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  draft: { tone: "warn", icon: PencilLine },
  in_review: { tone: "navy", icon: Hourglass },
  approved: { tone: "ok", icon: CheckCircle2 },
  cancelled: { tone: "neutral", icon: Ban },
};

export function RunBadge({ status, t }: { status: RunStatus; t: TFn }) {
  return (
    <Badge tone={RUN[status].tone} icon={RUN[status].icon}>
      {t(`workforce.payroll.status.${status}`)}
    </Badge>
  );
}

const BLOCKING: LineFlag[] = ["negative_net", "units_missing"];

export function FlagBadge({ flag, t }: { flag: LineFlag; t: TFn }) {
  return (
    <Badge tone={BLOCKING.includes(flag) ? "danger" : flag === "own_line" ? "neutral" : "warn"} icon={flag === "own_line" ? Info : AlertTriangle}>
      {t(`workforce.payroll.flag.${flag}`)}
    </Badge>
  );
}

/** Shown on every payroll screen: no tax rule, no advice, no payment. */
export function ReviewNotice({ t }: { t: TFn }) {
  return (
    <Alert tone="warning" className="mb-5" title={t("workforce.payroll.noticeTitle")}>
      {t("workforce.payroll.notice")}
    </Alert>
  );
}

/**
 * 404 without the module or the permission. A permission limited to one campus gets an explanation,
 * because a run shows the pay of everyone in the institution. Returns null when access is fine.
 */
export function payrollGate(ctx: WorkspaceCtx, t: TFn): ReactNode {
  if (!moduleEnabled(ctx, "payroll") || !can(ctx, "payroll.manage")) notFound();
  if (ctx.scope.get("payroll.manage") === null) return null;
  return (
    <>
      <PageHeader title={t("workforce.payroll.title")} />
      <Card>
        <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("workforce.payroll.error.scope")} />
      </Card>
    </>
  );
}

export const trimDays = (d: string) => d.replace(/\.0+$/, "");
