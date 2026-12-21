// One assessment: details, result entry (draft/returned), review decisions, publication,
// amendments after publication and the workflow history.
import { notFound } from "next/navigation";
import { History, Users } from "lucide-react";
import { Alert, Card, CardHeader, DefList, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getAssessment, localDateTimeInput, type AssessmentView } from "@/server/services/gradebook";
import { listPeriods } from "@/server/services/academics";
import { fmtDate, fmtDateTime, isUuid } from "../../../attendance/format";
import { AssessmentForm } from "../../assessment-form";
import { StatusBadge, fmtNum, fmtPct, hasKhmer, scoreText, sectionTitle } from "../../ui";
import { ResultsEditor } from "./results-editor";
import { AmendResult, ArchiveForm, PublishForm, ReviewForms } from "./workflow-forms";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.assessment.pageTitle") };
}

export default async function AssessmentPage({ params }: { params: Promise<{ slug: string; assessmentId: string }> }) {
  const { slug, assessmentId } = await params;
  if (!isUuid(assessmentId)) notFound();
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  let view: AssessmentView;
  try {
    view = await getAssessment(ctx, assessmentId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const { assessment: a, section: s, scheme, rows, access, amendments, history, summary } = view;
  const tz = ctx.institution.timezone;
  const base = `/w/${slug}/gradebook`;
  const periods = access.enter ? await listPeriods(ctx).catch(() => []) : [];
  const assignmentsOn = moduleEnabled(ctx, "assignments");
  const submissionsHref = a.accepts_submissions && assignmentsOn ? `/w/${slug}/assignments/${a.id}` : null;
  const locked = !(a.results_status === "draft" || a.results_status === "returned");

  return (
    <>
      <PageHeader
        back={{ href: `${base}/${s.id}`, label: sectionTitle(s) }}
        title={a.title}
        actions={
          <>
            <StatusBadge status={a.results_status} t={t} />
            {submissionsHref && (
              <LinkButton href={submissionsHref} variant="secondary" size="sm">
                {t("gradebook.assessment.viewSubmissions")}
              </LinkButton>
            )}
          </>
        }
      />

      {a.archived_at && (
        <Alert tone="warning" className="mb-4">
          {t("gradebook.assessment.archivedNote")}
        </Alert>
      )}

      <Card className="mb-4">
        <div className="p-4 sm:p-5">
          <DefList
            items={[
              [t("gradebook.assessment.kind"), t(`gradebook.kind.${a.kind}`)],
              [t("gradebook.assessment.date"), a.assessment_date ? fmtDate(locale, a.assessment_date) : t("gradebook.assessment.noDate")],
              [t("gradebook.assessment.maxScore"), fmtNum(a.max_score)],
              [t("gradebook.assessment.weight"), fmtNum(a.weight)],
              [t("gradebook.assessment.period"), a.period_name ?? "—"],
              [t("gradebook.section.scheme"), scheme?.name ?? t("gradebook.section.noScheme")],
              ...(a.accepts_submissions
                ? ([[t("gradebook.assessment.dueAt"), a.due_at ? fmtDateTime(locale, a.due_at, tz) : t("gradebook.assessment.noDue")]] as [string, string][])
                : []),
            ]}
          />
          {a.instructions && <p className="mt-4 text-sm whitespace-pre-line text-ink">{a.instructions}</p>}
        </div>
        <p className="border-t border-line px-4 py-2 text-sm text-ink-muted sm:px-5">
          {locked
            ? t("gradebook.assessment.snapshot", { count: rows.length })
            : t("gradebook.assessment.roster", { date: fmtDate(locale, view.rosterDate), count: rows.length })}
          {summary.average !== null && ` · ${t("gradebook.assessment.average", { pct: fmtPct(summary.average) })}`}
        </p>
      </Card>

      {/* Workflow state */}
      <div className="mb-4 space-y-3">
        {a.results_status === "returned" && a.review_comment && (
          <Alert tone="warning" title={t("gradebook.workflow.returnedTitle", { name: a.reviewed_by_name ?? "" })}>
            <p className="whitespace-pre-line">{a.review_comment}</p>
          </Alert>
        )}
        {a.results_status === "in_review" && (
          <Alert tone="info" title={t("gradebook.workflow.inReviewTitle")}>
            {t("gradebook.workflow.submittedBy", { name: a.submitted_by_name ?? "", time: a.submitted_at ? fmtDateTime(locale, a.submitted_at, tz) : "" })}
            {access.review && access.ownSubmission && <p className="mt-1 font-medium">{t("gradebook.error.ownSubmission")}</p>}
          </Alert>
        )}
        {a.results_status === "approved" && (
          <Alert tone="success" title={t("gradebook.workflow.approvedTitle")}>
            {t("gradebook.workflow.approvedBy", { name: a.reviewed_by_name ?? "", time: a.reviewed_at ? fmtDateTime(locale, a.reviewed_at, tz) : "" })}
            <p className="mt-1">{t("gradebook.workflow.notYetVisible")}</p>
          </Alert>
        )}
        {a.results_status === "published" && (
          <Alert tone="success" title={t("gradebook.workflow.publishedTitle")}>
            {t("gradebook.workflow.publishedBy", { name: a.published_by_name ?? "", time: a.published_at ? fmtDateTime(locale, a.published_at, tz) : "" })}
          </Alert>
        )}
        {(a.results_status === "draft" || a.results_status === "returned") && !access.enter && (
          <Alert tone="info">{t("gradebook.workflow.notSubmitted")}</Alert>
        )}
      </div>

      {(access.canApprove || access.canReturn) && (
        <Card className="mb-4">
          <CardHeader title={t("gradebook.review.decision")} description={t("gradebook.review.decisionHint")} />
          <div className="p-4 sm:p-5">
            <ReviewForms slug={slug} assessmentId={a.id} canApprove={access.canApprove} canReturn={access.canReturn} />
          </div>
        </Card>
      )}
      {access.canPublish && (
        <Card className="mb-4">
          <CardHeader title={t("gradebook.review.publishTitle")} description={t("gradebook.review.publishHint")} />
          <div className="p-4 sm:p-5">
            <PublishForm slug={slug} assessmentId={a.id} />
          </div>
        </Card>
      )}

      {/* Results */}
      {access.canEdit ? (
        <section aria-labelledby="entry-h" className="mb-4">
          <h2 id="entry-h" className="mb-2 text-base font-semibold">
            {t("gradebook.entry.title")}
          </h2>
          {rows.length === 0 ? (
            <Card>
              <EmptyState icon={Users} title={t("gradebook.entry.noRoster")} />
            </Card>
          ) : (
            <ResultsEditor
              slug={slug}
              assessmentId={a.id}
              maxScore={a.max_score}
              initialVersion={a.version}
              submissionsHref={submissionsHref}
              rows={rows.map((r) => ({
                personId: r.person_id,
                displayName: r.display_name,
                localName: r.local_name,
                studentNumber: r.student_number,
                submission: r.submission ? { attempt: r.submission.attempt, isLate: r.submission.is_late } : null,
              }))}
              initial={Object.fromEntries(rows.map((r) => [r.person_id, { score: r.score, mark: r.mark, comment: r.comment }]))}
            />
          )}
        </section>
      ) : (
        <Card className="mb-4">
          <CardHeader title={t("gradebook.entry.results")} />
          {rows.length === 0 ? (
            <EmptyState icon={Users} title={t("gradebook.entry.noRoster")} />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.person_id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-5">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{r.display_name}</p>
                    {r.local_name && (
                      <p className="text-sm break-words" lang={hasKhmer(r.local_name) ? "km" : undefined}>
                        {r.local_name}
                      </p>
                    )}
                    <p className="text-xs text-ink-muted">{r.student_number}</p>
                    {r.comment && <p className="mt-1 text-sm text-ink-muted">{r.comment}</p>}
                  </div>
                  <div className="flex flex-col items-start gap-1 sm:items-end">
                    <p className="tabular-nums">
                      <strong>{scoreText(t, r, a.max_score)}</strong>
                      {r.percent !== null && <span className="ml-2 text-sm text-ink-muted">{fmtPct(r.percent)}</span>}
                    </p>
                    {r.amended && <span className="text-xs text-ink-muted">{t("gradebook.result.amended")}</span>}
                    {access.canAmend && r.result_id && r.mark && (
                      <AmendResult slug={slug} resultId={r.result_id} name={r.display_name} score={r.score} mark={r.mark} maxScore={a.max_score} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {amendments.length > 0 && (
        <Card className="mb-4">
          <CardHeader title={t("gradebook.amend.history")} />
          <ol className="divide-y divide-line">
            {amendments.map((m) => (
              <li key={m.id} className="px-4 py-3 text-sm sm:px-5">
                <p className="font-medium">
                  {m.person_name}:{" "}
                  {t("gradebook.amend.change", { old: scoreText(t, { score: m.old_score, mark: m.old_mark }, a.max_score), new: scoreText(t, { score: m.new_score, mark: m.new_mark }, a.max_score) })}
                </p>
                <p className="mt-0.5">{m.reason}</p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {t("gradebook.amend.by", { name: m.editor })} · <time dateTime={new Date(m.created_at).toISOString()}>{fmtDateTime(locale, m.created_at, tz)}</time>
                </p>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <Card className="mb-4">
        <CardHeader title={t("gradebook.workflow.history")} />
        {history.length === 0 ? (
          <EmptyState icon={History} title={t("gradebook.workflow.historyEmpty")} />
        ) : (
          <ol className="divide-y divide-line">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5 text-sm sm:px-5">
                <span>
                  {t(`gradebook.event.${h.action.replace("gradebook.", "")}`)}
                  {h.actor_name && <span className="text-ink-muted"> · {h.actor_name}</span>}
                </span>
                <time className="text-ink-muted" dateTime={new Date(h.created_at).toISOString()}>
                  {fmtDateTime(locale, h.created_at, tz)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {access.enter && !a.archived_at && (
        <Card>
          <CardHeader title={t("gradebook.assessment.edit")} />
          <div className="space-y-4 p-4 sm:p-5">
            <AssessmentForm
              slug={slug}
              sectionId={s.id}
              periods={periods.map((p) => ({ id: p.id, name: p.name }))}
              scoringLocked={locked}
              assignmentsEnabled={assignmentsOn}
              values={{
                id: a.id,
                title: a.title,
                kind: a.kind,
                maxScore: a.max_score,
                weight: a.weight,
                assessmentDate: a.assessment_date ?? "",
                periodId: a.period_id ?? "",
                instructions: a.instructions ?? "",
                acceptsSubmissions: a.accepts_submissions,
                dueAt: localDateTimeInput(a.due_at, tz),
                allowLate: a.allow_late,
              }}
            />
            {!(a.results_status === "approved" || a.results_status === "published") && (
              <div className="border-t border-line pt-4">
                <ArchiveForm slug={slug} assessmentId={a.id} redirectTo={`${base}/${s.id}`} />
              </div>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
