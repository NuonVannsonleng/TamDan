// Published results of one learner, grouped by section (used by My results and the guardian
// view). Receives only published data from the server; nothing else is ever passed in. It shows the
// learner's own progress only: no class average and no place in a ranking.
import { Award } from "lucide-react";
import { Badge, Card, ClassTile, EmptyState } from "@/components/ui";
import { Ring, ScoreLine } from "@/components/figures";
import type { TFn, Locale } from "@/lib/i18n";
import { intlLocale } from "@/lib/i18n";
import type { PublishedAssessmentResult, PublishedSectionResults } from "@/server/services/gradebook";
import { fmtDate } from "../attendance/format";
import { PassBadge, fmtNum, fmtPct, scoreText, sectionTitle } from "./ui";

const SHOWN = 8; // newest scores on the line

export function PublishedResults({ sections, t, locale }: { sections: PublishedSectionResults[]; t: TFn; locale: Locale }) {
  if (!sections.length)
    return (
      <Card>
        <EmptyState icon={Award} title={t("gradebook.my.empty")} body={t("gradebook.my.emptyBody")} />
      </Card>
    );
  return (
    <div className="space-y-5">
      {sections.map((s) => (
        <SectionResults key={s.section_id} s={s} t={t} locale={locale} />
      ))}
    </div>
  );
}

function SectionResults({ s, t, locale }: { s: PublishedSectionResults; t: TFn; locale: Locale }) {
  const name = sectionTitle({ name: s.section_name, course_name: s.course_name });
  const scored = s.assessments.filter((a): a is PublishedAssessmentResult & { percent: number; assessment_date: string } => a.percent !== null && a.assessment_date !== null).slice(-SHOWN);
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "short", timeZone: "UTC" });
  const overall = fmtPct(s.percent);
  return (
    <Card aria-labelledby={`r-${s.section_id}`} className="overflow-hidden">
      <div className="grid gap-6 border-b border-line p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:items-center">
        <div className="flex items-center gap-5">
          {s.percent === null ? (
            <ClassTile name={s.section_name} size="lg" />
          ) : (
            <Ring size={112} stroke={11} value={s.percent / 100} tone={s.passed === false ? "warn" : "brand"} label={`${t("gradebook.my.overall")}: ${overall}`}>
              <span className={overall.length > 4 ? "text-base font-bold tabular-nums text-heading" : "text-2xl font-bold tabular-nums text-heading"}>{overall}</span>
            </Ring>
          )}
          <div className="min-w-0">
            <h2 id={`r-${s.section_id}`} className="text-pretty break-words text-lg font-bold text-heading">
              {name}
            </h2>
            <p className="text-sm text-ink-muted">{s.scheme ? s.scheme.name : t("gradebook.my.noScheme")}</p>
            <p className="mt-2 flex flex-wrap items-center gap-1.5">
              {s.band && <Badge tone="navy">{s.band}</Badge>}
              <PassBadge passed={s.passed} t={t} />
            </p>
          </div>
        </div>
        {scored.length > 2 && (
          <div className="pt-4 lg:pt-0">
            <ScoreLine
              label={t("gradebook.my.line", { name, scores: scored.map((a) => fmtPct(a.percent)).join(", ") })}
              pass={s.scheme ? { value: s.scheme.passPercent, text: t("gradebook.my.passLine", { percent: fmtPct(s.scheme.passPercent) }) } : undefined}
              points={scored.map((a) => ({
                key: a.id,
                value: Math.min(100, Math.max(0, a.percent)),
                text: fmtPct(a.percent),
                short: day.format(new Date(`${a.assessment_date}T00:00:00Z`)),
                detail: `${a.title}: ${scoreText(t, a, a.max_score)}`,
              }))}
            />
          </div>
        )}
      </div>
      {/* Newest first: that is what people come for. */}
      <ul className="divide-y divide-line">
        {[...s.assessments].reverse().map((a) => (
          <li key={a.id} className="px-4 py-3 sm:px-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words font-medium">{a.title}</p>
                <p className="text-xs text-ink-muted">
                  {t(`gradebook.kind.${a.kind}`)}
                  {a.assessment_date ? `, ${fmtDate(locale, a.assessment_date)}` : ""}, {t("gradebook.assessment.weightShort", { weight: fmtNum(a.weight) })}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="tabular-nums">
                  <strong>{scoreText(t, a, a.max_score)}</strong>
                </p>
                {a.percent !== null && <p className="text-sm tabular-nums text-ink-muted">{fmtPct(a.percent)}</p>}
              </div>
            </div>
            {a.percent !== null && (
              <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="bar-fill h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, Math.max(0, a.percent))}%` }} />
              </div>
            )}
            {a.comment && <p className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">{a.comment}</p>}
            {a.amended && <p className="mt-1 text-xs text-ink-muted">{t("gradebook.result.amended")}</p>}
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-4 py-2 text-xs text-ink-muted sm:px-6">{t("gradebook.my.formula")}</p>
    </Card>
  );
}
