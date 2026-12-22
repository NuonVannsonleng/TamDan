// Shared pieces of the help screens (server-safe, no hooks).
import { CheckCircle2, CircleDot, Clock, Hourglass, Lock, ShieldOff, Siren, type LucideIcon } from "lucide-react";
import { Alert, Badge, Card, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import type { WorkspaceCtx } from "@/server/access/context";
import { canSeeQueue, canSeeTopics, type HelpStatus } from "@/server/services/help";
import { Tabs } from "../students/people-ui";

const STATUS: Record<HelpStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  open: { tone: "warn", icon: CircleDot },
  in_progress: { tone: "navy", icon: Clock },
  waiting: { tone: "neutral", icon: Hourglass },
  resolved: { tone: "ok", icon: CheckCircle2 },
};

/** `mine`: worded for the person who asked ("Waiting for you"). */
export function HelpStatusBadge({ status, mine, t }: { status: HelpStatus; mine?: boolean; t: TFn }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`help.${mine ? "statusMine" : "status"}.${status}`)}
    </Badge>
  );
}

export function RequestFlags({ urgent, confidential, t }: { urgent: boolean; confidential: boolean; t: TFn }) {
  return (
    <>
      {urgent && (
        <Badge tone="danger" icon={Siren}>
          {t("help.urgent")}
        </Badge>
      )}
      {confidential && (
        <Badge tone="navy" icon={Lock}>
          {t("help.confidential")}
        </Badge>
      )}
    </>
  );
}

export function HelpModuleOff({ t }: { t: TFn }) {
  return (
    <>
      <PageHeader title={t("help.title")} />
      <Card>
        <EmptyState icon={ShieldOff} title={t("help.moduleOff")} body={t("help.moduleOffBody")} />
      </Card>
    </>
  );
}

export function EmergencyNote({ t }: { t: TFn }) {
  return <Alert tone="warning">{t("help.notForEmergencies")}</Alert>;
}

/** Only people who answer requests have more than one section. */
export function HelpTabs({ ctx, current, t }: { ctx: WorkspaceCtx; current: "mine" | "queue" | "topics"; t: TFn }) {
  if (!canSeeQueue(ctx)) return null;
  const base = `/w/${ctx.institution.slug}/help`;
  const tabs = [
    { key: "queue", label: t("help.tabs.queue"), href: `${base}/queue` },
    { key: "mine", label: t("help.tabs.mine"), href: base },
    ...(canSeeTopics(ctx) ? [{ key: "topics", label: t("help.tabs.topics"), href: `${base}/topics` }] : []),
  ];
  return <Tabs tabs={tabs} current={current} label={t("help.tabs.label")} />;
}
