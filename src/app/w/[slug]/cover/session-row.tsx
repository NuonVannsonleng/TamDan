// One class whose teacher is away: when, what, who is away and who covers. Shows no leave details.
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, MapPin, UserRoundCheck, UserRoundX } from "lucide-react";
import { Badge } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import { hhmm } from "@/lib/dates";
import type { AwaySession } from "@/server/services/cover";
import { fmtDate, fmtWeekdayDate } from "../attendance/format";
import { sessionTitle } from "../attendance/session-card";

export function awayText(t: TFn, locale: Locale, s: { away_from: string; away_to: string }) {
  return s.away_from === s.away_to ? t("leave.cover.awayOn", { date: fmtDate(locale, s.away_from) }) : t("leave.cover.awayDates", { from: fmtDate(locale, s.away_from), to: fmtDate(locale, s.away_to) });
}

export function CoverSessionRow({ s, t, locale, showAbsence = true, actions }: { s: AwaySession; t: TFn; locale: Locale; showAbsence?: boolean; actions?: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold text-ink">{fmtWeekdayDate(locale, s.date)}</span>
          <span className="tabular-nums text-ink">
            {hhmm(s.start_time)}–{hhmm(s.end_time)}
          </span>
          {s.register_status === "submitted" && (
            <Badge tone="ok" icon={CheckCircle2}>
              {t("leave.cover.registerDone")}
            </Badge>
          )}
        </p>
        <p className="mt-0.5 font-medium break-words text-ink">{sessionTitle(s)}</p>
        {showAbsence && (
          <p className="text-sm break-words text-ink-muted">
            {s.absent_name} · {awayText(t, locale, s)}
          </p>
        )}
        <p className="flex items-center gap-1 text-sm text-ink-muted">
          <MapPin aria-hidden className="h-3.5 w-3.5 shrink-0" />
          {[s.room_name, s.campus_name].filter(Boolean).join(" · ")}
        </p>
        {s.other_teachers.length > 0 && <p className="text-sm break-words text-ink-muted">{t("leave.cover.alsoTeaching", { names: s.other_teachers.join(", ") })}</p>}
        <p className={`mt-1 flex items-start gap-1.5 text-sm font-medium ${s.cover ? "text-ok" : s.needs_cover ? "text-danger" : "text-ink-muted"}`}>
          {s.cover ? <UserRoundCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> : <UserRoundX aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="min-w-0 break-words">{s.cover ? t("leave.cover.by", { name: s.cover.name }) : t(s.needs_cover ? "leave.cover.needs" : "leave.cover.notCovered")}</span>
        </p>
        {s.cover?.note && (
          <p className="text-sm break-words text-ink-muted">
            {t("leave.cover.noteLabel")}: {s.cover.note}
          </p>
        )}
        {s.cover && s.cover.register_access !== "ok" && s.register_status !== "submitted" && (
          <p className="mt-1 flex items-start gap-1.5 text-sm text-warn">
            <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            {t(`leave.cover.access.${s.cover.register_access}`)}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-col gap-2 sm:shrink-0 sm:items-end">{actions}</div>}
    </li>
  );
}
