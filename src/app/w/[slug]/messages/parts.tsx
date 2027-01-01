// Shared pieces of the messaging screens (server-safe, no hooks).
import { Ban, CheckCircle2, Clock, FlaskConical, HelpCircle, Mail, MinusCircle, Send, ShieldOff, Smartphone, XCircle, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import type { BatchCounts } from "@/server/services/messaging";
import { telegramMode } from "@/server/services/telegram";
import { emailIsReal, type Channel, type DeliveryStatus } from "@/server/services/messaging-core";

/** Permanent label on every messaging screen: phone messages are always simulated, email and Telegram until they are switched on. */
export function SimulatedNote({ t, demo }: { t: TFn; demo: boolean }) {
  const [email, telegram] = [emailIsReal(demo), telegramMode(demo) === "telegram"];
  return (
    <div role="note" className="mb-5 flex gap-3 rounded-lg border-2 border-dashed border-warn/40 bg-warn-50 px-4 py-3 text-sm text-ink">
      <FlaskConical aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
      <div className="min-w-0">
        <p className="font-semibold text-warn">{t("messaging.simulated.title")}</p>
        <p>{t(`messaging.simulated.${email && telegram ? "exceptBoth" : email ? "exceptEmail" : telegram ? "exceptTelegram" : "body"}`)}</p>
      </div>
    </div>
  );
}

export function MessagingOff({ title, t }: { title: string; t: TFn }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState icon={ShieldOff} title={t("messaging.moduleOff")} body={t("messaging.moduleOffBody")} />
      </Card>
    </>
  );
}

const STATUS: Record<DeliveryStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  queued: { tone: "navy", icon: Clock },
  sending: { tone: "navy", icon: Clock },
  sent: { tone: "ok", icon: CheckCircle2 },
  failed: { tone: "danger", icon: XCircle },
  uncertain: { tone: "warn", icon: HelpCircle },
  skipped: { tone: "neutral", icon: MinusCircle },
  cancelled: { tone: "neutral", icon: Ban },
};

export function DeliveryBadge({ status, t }: { status: DeliveryStatus; t: TFn }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`messaging.status.${status}`)}
    </Badge>
  );
}

const COUNT_STATUS = { failed: "failed", uncertain: "uncertain", waiting: "queued", sent: "sent", skipped: "skipped", cancelled: "cancelled" } as const;

/** Non-zero totals, failures first. */
export function CountBadges({ counts, t }: { counts: BatchCounts; t: TFn }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {(Object.keys(COUNT_STATUS) as (keyof typeof COUNT_STATUS)[])
        .filter((k) => counts[k] > 0)
        .map((k) => (
          <li key={k}>
            <Badge tone={STATUS[COUNT_STATUS[k]].tone} icon={STATUS[COUNT_STATUS[k]].icon}>
              {t(`messaging.count.${k}`, { n: counts[k] })}
            </Badge>
          </li>
        ))}
    </ul>
  );
}

export function ChannelName({ channel, t }: { channel: Channel; t: TFn }) {
  const Icon = channel === "email" ? Mail : channel === "telegram" ? Send : Smartphone;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
      {t(`messaging.channel.${channel}`)}
    </span>
  );
}

/** A broadcast's subject, or a notice's wording with its details left out. */
export const batchTitle = (t: TFn, b: { subject: string | null; template_key: string | null }) => b.subject ?? t(`${b.template_key}.title`).replace(/\{\w+\}/g, "…");
