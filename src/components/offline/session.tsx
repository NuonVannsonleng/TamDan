"use client";
// How a register on this device is shown, on the offline page and in the online app.
import { useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, PencilLine, Smartphone, Trash2 } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { useLocale, useT } from "@/components/i18n";
import { intlLocale, type Locale } from "@/lib/i18n";
import { hhmm } from "@/lib/dates";
import type { DeviceSession, Notice } from "@/lib/offline/vault";

export const fmtDay = (locale: Locale, iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
export const fmtMoment = (locale: Locale, ms: number, timeZone: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(ms);

export function SessionStateBadge({ s }: { s: DeviceSession }) {
  const t = useT();
  if (s.sent) return <Badge tone={s.sent.draft ? "warn" : "ok"} icon={s.sent.draft ? PencilLine : CheckCircle2}>{t(s.sent.draft ? "offline.state.sentDraft" : "offline.state.sent")}</Badge>;
  if (s.unsent && s.problem) return <Badge tone="danger" icon={AlertTriangle}>{t("offline.state.attention")}</Badge>;
  if (s.unsent) return <Badge tone={s.finished ? "brand" : "warn"} icon={s.finished ? Smartphone : PencilLine}>{t(s.finished ? "offline.state.ready" : "offline.state.started")}</Badge>;
  return <Badge tone="neutral" icon={CircleDashed}>{t("offline.state.open")}</Badge>;
}

/** Class, time, state and what happens to unsent marks. */
export function SessionSummary({ s, timezone }: { s: DeviceSession; timezone: string }) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-semibold tabular-nums text-ink">
          {hhmm(s.startTime)}–{hhmm(s.endTime)}
        </span>
        <SessionStateBadge s={s} />
      </p>
      <p className="mt-0.5 font-medium break-words text-ink">{s.label}</p>
      <p className="text-sm text-ink-muted">
        {fmtDay(locale, s.date)}
        {!s.sent && !(s.expired && s.unsent) && <> · {t("offline.count", { marked: s.marked, total: s.total })}</>}
      </p>
      {s.unsent && (
        <p className="mt-0.5 text-sm text-ink">
          {s.expired ? t("offline.namesHidden", { marked: s.marked }) : `${t("offline.onDevice")}.`} {s.deleteAt !== null && t("offline.deleteAt", { time: fmtMoment(locale, s.deleteAt, timezone) })}
        </p>
      )}
    </div>
  );
}

export function noticeText(t: ReturnType<typeof useT>, locale: Locale, n: Notice) {
  return t(`offline.notice.${n.kind}`, { label: n.label, date: fmtDay(locale, n.date) });
}

/** Deleting marks always takes a second, explicit press. */
export function RemoveButton({ label, ask, onRemove, testId }: { label: string; ask: string; onRemove: () => Promise<void>; testId: string }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <Button variant="ghost" onClick={() => setAsking(true)} data-testid={testId}>
        <Trash2 aria-hidden className="h-4 w-4" />
        {label}
      </Button>
    );
  return (
    <div role="alertdialog" aria-label={ask} className="w-full rounded-lg border border-danger/20 bg-danger-50 p-3 text-sm text-ink">
      <p className="font-medium">{ask}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="danger" data-testid={`${testId}-yes`} onClick={() => void onRemove().finally(() => setAsking(false))}>
          {t("offline.removeYes")}
        </Button>
        <Button variant="secondary" autoFocus onClick={() => setAsking(false)}>
          {t("offline.cancel")}
        </Button>
      </div>
    </div>
  );
}
