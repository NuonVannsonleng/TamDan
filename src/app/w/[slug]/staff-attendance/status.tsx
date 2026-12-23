// Staff attendance status display. Server-safe: no hooks. Every status pairs text with an icon.
import { CalendarOff, Check, CircleDashed, CircleSlash2, Clock, X, type LucideIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import type { StaffStatus } from "@/server/services/staff-attendance";

export const STATUS_KEYS: StaffStatus[] = ["present", "late", "half_day", "absent", "on_leave"];

export const STATUS_STYLE: Record<StaffStatus, { Icon: LucideIcon; tone: BadgeTone; on: string; off: string }> = {
  present: { Icon: Check, tone: "ok", on: "bg-ok-solid text-white border-ok-solid", off: "text-ok border-line hover:border-ok" },
  late: { Icon: Clock, tone: "warn", on: "bg-warn-solid text-white border-warn-solid", off: "text-warn border-line hover:border-warn" },
  half_day: { Icon: CircleSlash2, tone: "brand", on: "bg-action text-white border-action", off: "text-brand-800 border-line hover:border-brand-700" },
  absent: { Icon: X, tone: "danger", on: "bg-danger-solid text-white border-danger-solid", off: "text-danger border-line hover:border-danger" },
  on_leave: { Icon: CalendarOff, tone: "navy", on: "bg-navy-800 text-white border-navy-800", off: "text-heading border-line hover:border-navy-800" },
};

export function StaffStatusBadge({ status, t }: { status: StaffStatus | null; t: TFn }) {
  if (!status)
    return (
      <Badge tone="warn" icon={CircleDashed}>
        {t("workforce.attendance.unmarked")}
      </Badge>
    );
  const s = STATUS_STYLE[status];
  return (
    <Badge tone={s.tone} icon={s.Icon}>
      {t(`workforce.attendance.status.${status}`)}
    </Badge>
  );
}

/** "07:30 – 16:30", with a dash for a missing side; empty when neither is recorded. */
export const timesText = (e: { checkIn?: string | null; checkOut?: string | null }) => (e.checkIn || e.checkOut ? `${e.checkIn ?? "—"} – ${e.checkOut ?? "—"}` : "");
