// A learner's submitted attendance: counts, the first-release rate formula and the dated list.
// Server component; used on the student profile and in the guardian portal.
import { CalendarX2, CheckCircle2, Clock, PenLine, ShieldQuestion, XCircle } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, Stat, Table, Td, Th, type BadgeTone } from "@/components/ui";
import { formatRate, type PersonAttendanceRow, type RateSummary } from "@/server/services/attendance";
import type { TFn } from "@/lib/i18n";
import { fmtDate } from "./people-ui";

const MARK: Record<string, { tone: BadgeTone; icon: typeof CheckCircle2 }> = {
  present: { tone: "ok", icon: CheckCircle2 },
  late: { tone: "warn", icon: Clock },
  absent: { tone: "danger", icon: XCircle },
  excused: { tone: "navy", icon: ShieldQuestion },
};

export function AttendanceHistory({ rows, summary, t, locale }: { rows: PersonAttendanceRow[]; summary: RateSummary; t: TFn; locale: string }) {
  if (!rows.length) {
    return (
      <Card>
        <EmptyState icon={CalendarX2} title={t("people.attendance.noSubmitted")} body={t("people.attendance.noSubmittedBody")} />
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label={t("people.attendance.rate")}
          value={summary.rate === null ? "—" : formatRate(summary)}
          hint={summary.rate === null ? t("people.attendance.noEligible") : t("people.attendance.attendedOf", { attended: summary.attended, eligible: summary.eligible })}
        />
        <Stat label={t("people.attendance.mark.present")} value={summary.present} />
        <Stat label={t("people.attendance.mark.late")} value={summary.late} />
        <Stat label={t("people.attendance.mark.absent")} value={summary.absent} />
      </div>
      <p className="rounded-lg bg-surface-2 px-4 py-3 text-sm text-ink">
        <span className="font-medium">{t("people.attendance.formulaTitle")}</span> {t("people.attendance.formula")}{" "}
        {t("people.attendance.formulaCounts", {
          present: summary.present,
          late: summary.late,
          absent: summary.absent,
          excused: summary.excused,
        })}
      </p>
      <Card>
        <CardHeader title={t("people.attendance.history")} description={t("people.attendance.historyHint")} />
        <Table caption={t("people.attendance.history")}>
          <thead>
            <tr>
              <Th>{t("common.date")}</Th>
              <Th>{t("people.attendance.class")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const m = MARK[r.status] ?? MARK.excused;
              return (
                <tr key={`${r.date}-${r.start_time}-${i}`}>
                  <Td className="whitespace-nowrap">
                    {fmtDate(r.date, locale)} <span className="text-xs text-ink-muted">{String(r.start_time).slice(0, 5)}</span>
                  </Td>
                  <Td>
                    {r.section_name}
                    {r.course_name && <p className="text-xs text-ink-muted">{r.course_name}</p>}
                  </Td>
                  <Td>
                    <span className="flex flex-wrap items-center gap-1">
                      <Badge tone={m.tone} icon={m.icon}>
                        {t(`people.attendance.mark.${r.status}`)}
                      </Badge>
                      {r.corrected && (
                        <Badge tone="neutral" icon={PenLine}>
                          {t("people.attendance.corrected")}
                        </Badge>
                      )}
                    </span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
