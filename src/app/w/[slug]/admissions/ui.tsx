// Shared presentational helpers for admissions (staff and applicant pages). Server-safe: no hooks.
// Statuses always pair text with an icon.
import { CheckCircle2, Eye, FilePen, GraduationCap, Hourglass, Send, Undo2, XCircle, DoorOpen, DoorClosed, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

const APP_STATUS: Record<string, { tone: BadgeTone; icon: LucideIcon }> = {
  draft: { tone: "neutral", icon: FilePen },
  submitted: { tone: "navy", icon: Send },
  under_review: { tone: "brand", icon: Eye },
  accepted: { tone: "ok", icon: CheckCircle2 },
  waitlisted: { tone: "warn", icon: Hourglass },
  rejected: { tone: "danger", icon: XCircle },
  withdrawn: { tone: "neutral", icon: Undo2 },
  enrolled: { tone: "ok", icon: GraduationCap },
};

export function ApplicationStatusBadge({ status, t }: { status: string; t: TFn }) {
  const s = APP_STATUS[status] ?? APP_STATUS.draft;
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`admissions.status.${status}`)}
    </Badge>
  );
}

export function CycleStatusBadge({ status, openNow, t }: { status: string; openNow: boolean; t: TFn }) {
  if (status === "open" && openNow)
    return (
      <Badge tone="ok" icon={DoorOpen}>
        {t("admissions.cycleStatus.openNow")}
      </Badge>
    );
  if (status === "open")
    return (
      <Badge tone="warn" icon={DoorOpen}>
        {t("admissions.cycleStatus.openOutside")}
      </Badge>
    );
  if (status === "closed")
    return (
      <Badge tone="neutral" icon={DoorClosed}>
        {t("admissions.cycleStatus.closed")}
      </Badge>
    );
  return (
    <Badge tone="neutral" icon={FilePen}>
      {t("admissions.cycleStatus.draft")}
    </Badge>
  );
}

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

export function fmtDateTime(v: Date | string | null | undefined, locale: string, timeZone: string): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(d);
}
