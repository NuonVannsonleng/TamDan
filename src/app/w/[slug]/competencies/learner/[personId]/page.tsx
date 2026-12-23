import { notFound } from "next/navigation";
import { Award } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { moduleEnabled } from "@/server/access/context";
import { learnerProgress } from "@/server/services/competencies";
import { intlLocale } from "@/lib/i18n";
import { fmtDate } from "../../../classes/labels";
import { OutcomeBadge } from "../../outcome-badge";

export const metadata = { title: "Competency progress" };

export default async function LearnerProgressPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "competencies") || !/^[0-9a-f-]{36}$/i.test(personId)) notFound();

  let progress;
  try {
    progress = await learnerProgress(ctx, personId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const self = ctx.isStudent && ctx.personId === personId;

  return (
    <>
      <PageHeader
        title={self ? t("competencies.progress.my") : progress.person.display_name}
        description={self ? undefined : `${t("competencies.progress.title")} · ${progress.person.student_number}`}
        back={{ href: `/w/${slug}/competencies`, label: t("competencies.title") }}
      />
      <div className="space-y-5">
        {progress.groups.length === 0 ? (
          <Card>
            <EmptyState icon={Award} title={t("competencies.progress.empty")} />
          </Card>
        ) : (
          progress.groups.map((g) => (
            <Card key={g.section_id} aria-labelledby={`g-${g.section_id}`}>
              <CardHeader
                id={`g-${g.section_id}`}
                title={g.section_name}
                description={[g.program_name, g.course_name].filter(Boolean).join(" · ")}
                actions={
                  <>
                    {!g.active && <Badge>{t("competencies.progress.past")}</Badge>}
                    <Badge tone={g.competent === g.total ? "ok" : "brand"} icon={Award}>
                      {t("competencies.progress.of", { done: g.competent, total: g.total })}
                    </Badge>
                  </>
                }
              />
              <div className="px-4 pt-3 sm:px-5" aria-hidden>
                <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                  <div className="bar-fill h-full rounded-full bg-brand-700" style={{ width: `${g.total ? Math.round((g.competent / g.total) * 100) : 0}%` }} />
                </div>
              </div>
              <ol className="divide-y divide-line">
                {g.competencies.map((c) => (
                  <li key={c.id} className="px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="min-w-0 font-medium text-ink">
                        {c.code && <span className="mr-1 text-ink-muted">{c.code}</span>}
                        {c.title}
                      </p>
                      <OutcomeBadge outcome={c.current?.outcome} t={t} />
                    </div>
                    {c.current ? (
                      <p className="mt-1 text-sm text-ink-muted">
                        {fmtDate(c.current.assessed_on, locale)}
                        {c.current.assessed_by_name && <> · {t("competencies.record.by", { name: c.current.assessed_by_name })}</>}
                        {c.current.evidence && <span className="mt-0.5 block whitespace-pre-wrap break-words text-ink">{c.current.evidence}</span>}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-ink-muted">{t("competencies.progress.noHistory")}</p>
                    )}
                    {c.history.length > 1 && (
                      <details className="mt-1">
                        <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">
                          {t("competencies.progress.history", { n: c.history.length })}
                        </summary>
                        <ol className="mt-1 space-y-2 border-l-2 border-line pl-3">
                          {c.history.map((h) => (
                            <li key={h.id} className="text-sm">
                              <div className="flex flex-wrap items-center gap-2">
                                <OutcomeBadge outcome={h.outcome} t={t} />
                                <span className="text-ink-muted">
                                  {fmtDate(h.assessed_on, locale)}
                                  {h.assessed_by_name && <> · {t("competencies.record.by", { name: h.assessed_by_name })}</>}
                                </span>
                              </div>
                              {h.evidence && <p className="mt-0.5 whitespace-pre-wrap break-words text-ink">{h.evidence}</p>}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            </Card>
          ))
        )}
      </div>
    </>
  );
}
