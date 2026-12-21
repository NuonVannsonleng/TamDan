// Published results of one learner, grouped by section (used by My results and the guardian
// view). Receives only published data from the server; nothing else is ever passed in.
import { Award } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui";
import type { TFn, Locale } from "@/lib/i18n";
import type { PublishedSectionResults } from "@/server/services/gradebook";
import { fmtDate } from "../attendance/format";
import { PassBadge, fmtNum, fmtPct, scoreText, sectionTitle } from "./ui";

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
        <Card key={s.section_id}>
          <CardHeader
            title={sectionTitle({ name: s.section_name, course_name: s.course_name })}
            description={s.scheme ? s.scheme.name : t("gradebook.my.noScheme")}
            actions={
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-semibold tabular-nums" aria-label={t("gradebook.my.overall")}>
                  {fmtPct(s.percent)}
                </span>
                {s.band && <Badge tone="navy">{s.band}</Badge>}
                <PassBadge passed={s.passed} t={t} />
              </span>
            }
          />
          <ul className="divide-y divide-line">
            {s.assessments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="font-medium break-words">{a.title}</p>
                  <p className="text-xs text-ink-muted">
                    {t(`gradebook.kind.${a.kind}`)}
                    {a.assessment_date ? ` · ${fmtDate(locale, a.assessment_date)}` : ""} · {t("gradebook.assessment.weightShort", { weight: fmtNum(a.weight) })}
                  </p>
                  {a.comment && <p className="mt-1 text-sm text-ink-muted">{a.comment}</p>}
                </div>
                <div className="text-right">
                  <p className="tabular-nums">
                    <strong>{scoreText(t, a, a.max_score)}</strong>
                    {a.percent !== null && <span className="ml-2 text-sm text-ink-muted">{fmtPct(a.percent)}</span>}
                  </p>
                  {a.amended && <p className="text-xs text-ink-muted">{t("gradebook.result.amended")}</p>}
                </div>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2 text-xs text-ink-muted sm:px-5">{t("gradebook.my.formula")}</p>
        </Card>
      ))}
    </div>
  );
}
