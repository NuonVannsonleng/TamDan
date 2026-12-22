// Shared pieces of the integrations screens (server-safe, no hooks).
import type { ReactNode } from "react";
import { AlertTriangle, Ban, CalendarX2, CheckCircle2, Clock, FlaskConical, PauseCircle, ShieldOff, XCircle, type LucideIcon } from "lucide-react";
import { Alert, Badge, Card, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { webhooksSimulated, type ApiKeyRow, type EndpointRow } from "@/server/services/integrations";
import type { WebhookDeliveryStatus } from "@/server/services/webhooks-core";

/** Permanent label on every webhook screen while sending is simulated. */
export function SendingNote({ t }: { t: TFn }) {
  if (!webhooksSimulated())
    return (
      <Alert tone="info" title={t("integrations.live.title")} className="mb-5">
        {t("integrations.live.body")}
      </Alert>
    );
  return (
    <div role="note" className="mb-5 flex gap-3 rounded-lg border-2 border-dashed border-warn/40 bg-warn-50 px-4 py-3 text-sm text-ink">
      <FlaskConical aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
      <div className="min-w-0">
        <p className="font-semibold text-warn">{t("integrations.simulated.title")}</p>
        <p>{t("integrations.simulated.body")}</p>
      </div>
    </div>
  );
}

export function IntegrationsOff({ title, t }: { title: string; t: TFn }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState icon={ShieldOff} title={t("integrations.moduleOff")} body={t("integrations.moduleOffBody")} />
      </Card>
    </>
  );
}

type Look = { tone: BadgeTone; icon: LucideIcon };
const KEY: Record<ApiKeyRow["state"], Look> = {
  active: { tone: "ok", icon: CheckCircle2 },
  expired: { tone: "warn", icon: CalendarX2 },
  revoked: { tone: "neutral", icon: Ban },
};
export const KeyBadge = ({ state, t }: { state: ApiKeyRow["state"]; t: TFn }) => (
  <Badge {...KEY[state]}>{t(`integrations.keys.state.${state}`)}</Badge>
);

const ENDPOINT: Record<EndpointRow["status"], Look> = {
  active: { tone: "ok", icon: CheckCircle2 },
  paused: { tone: "warn", icon: PauseCircle },
  removed: { tone: "neutral", icon: Ban },
};
export const EndpointBadge = ({ status, t }: { status: EndpointRow["status"]; t: TFn }) => (
  <Badge {...ENDPOINT[status]}>{t(`integrations.hooks.status.${status}`)}</Badge>
);

const DELIVERY: Record<WebhookDeliveryStatus, Look> = {
  queued: { tone: "navy", icon: Clock },
  sending: { tone: "navy", icon: Clock },
  delivered: { tone: "ok", icon: CheckCircle2 },
  failed: { tone: "danger", icon: XCircle },
  cancelled: { tone: "neutral", icon: Ban },
};
export const DeliveryBadge = ({ status, t }: { status: WebhookDeliveryStatus; t: TFn }) => (
  <Badge {...DELIVERY[status]}>{t(`integrations.delivery.status.${status}`)}</Badge>
);

/** Totals of an endpoint, failures first, zeros left out. */
export function EndpointCounts({ e, t }: { e: EndpointRow; t: TFn }) {
  const shown = ([["failed", "danger", AlertTriangle], ["waiting", "navy", Clock], ["delivered", "ok", CheckCircle2]] as const).filter(([k]) => e[k] > 0);
  return shown.length === 0 ? null : (
    <ul className="flex flex-wrap gap-1.5">
      {shown.map(([k, tone, icon]) => (
        <li key={k}>
          <Badge tone={tone} icon={icon}>
            {t(`integrations.hooks.count.${k}`, { n: e[k] })}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** Code that scrolls inside its own box, so the page never does. */
export const Code = ({ children, label }: { children: ReactNode; label: string }) => (
  <pre tabIndex={0} aria-label={label} className="max-w-full overflow-x-auto rounded-lg border border-line bg-surface p-3 text-xs leading-relaxed text-ink">
    <code>{children}</code>
  </pre>
);
