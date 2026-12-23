// One assignment. Learners (enrolled in the section) see the brief, submit and see their attempt
// history; teachers/staff see every learner's submissions and mark them in the gradebook.
import { notFound } from "next/navigation";
import { Download, FileText, History } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { assignmentSubmissions, getMyAssignment, type AttemptView, type MyAssignmentView, type SubmissionsView } from "@/server/services/submissions";
import type { Locale, TFn } from "@/lib/i18n";
import { fmtDateTime, isUuid } from "../../attendance/format";
import { fmtNum, sectionTitle } from "../../gradebook/ui";
import { SubmissionBadge, fmtBytes } from "../ui";
import { SubmitForm } from "./submit-form";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("assignments.title") };
}

export default async function AssignmentPage({ params }: { params: Promise<{ slug: string; assessmentId: string }> }) {
  const { slug, assessmentId } = await params;
  if (!isUuid(assessmentId)) notFound();
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "assignments")) notFound();
  const t = await getT();
  const locale = await getLocale();
  const tz = ctx.institution.timezone;

  // A learner enrolled in the section gets the learner view; otherwise the staff view.
  let mine: MyAssignmentView | null = null;
  if (ctx.isStudent) {
    try {
      mine = await getMyAssignment(ctx, assessmentId);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
    }
  }
  if (mine) return <LearnerView slug={slug} view={mine} t={t} locale={locale} tz={tz} />;

  let staff: SubmissionsView;
  try {
    staff = await assignmentSubmissions(ctx, assessmentId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  return <StaffView slug={slug} view={staff} t={t} locale={locale} tz={tz} />;
}

function Attempt({ a, slug, t, locale, tz }: { a: AttemptView; slug: string; t: TFn; locale: Locale; tz: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-muted">
        {t("assignments.attempt", { n: a.attempt })} · <time dateTime={new Date(a.submitted_at).toISOString()}>{fmtDateTime(locale, a.submitted_at, tz)}</time>
        {a.is_late && <strong className="ml-1 text-warn">· {t("assignments.status.late")}</strong>}
      </p>
      {a.body && <p className="text-sm break-words whitespace-pre-line text-ink">{a.body}</p>}
      {a.files.length > 0 && (
        <ul className="space-y-1">
          {a.files.map((f) => (
            <li key={f.id}>
              <a href={`/api/w/${slug}/submissions/${f.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm text-brand-700 hover:underline" download>
                <Download aria-hidden className="h-4 w-4" />
                <span className="break-all">{f.filename}</span>
                <span className="text-ink-muted">({fmtBytes(f.size_bytes)})</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LearnerView({ slug, view, t, locale, tz }: { slug: string; view: MyAssignmentView; t: TFn; locale: Locale; tz: string }) {
  const a = view.assignment;
  return (
    <>
      <PageHeader
        back={{ href: `/w/${slug}/assignments`, label: t("assignments.title") }}
        title={a.title}
        description={sectionTitle({ name: a.section_name, course_name: a.course_name })}
        actions={<SubmissionBadge status={view.status} t={t} />}
      />
      <Card className="mb-4">
        <div className="space-y-2 p-4 sm:p-5">
          <p className="text-sm">
            <strong>{a.due_at ? t("assignments.due", { time: fmtDateTime(locale, a.due_at, tz) }) : t("assignments.noDue")}</strong>
            {a.due_at && <span className="text-ink-muted"> · {a.allow_late ? t("assignments.lateAllowed") : t("assignments.lateNotAllowed")}</span>}
          </p>
          {a.instructions && <p className="text-sm whitespace-pre-line text-ink">{a.instructions}</p>}
        </div>
      </Card>

      {view.result && (
        <Alert tone="success" title={t("assignments.resultTitle")} className="mb-4">
          {view.result.mark === "graded" ? `${fmtNum(view.result.score)} / ${fmtNum(a.max_score)}` : t(`gradebook.mark.${view.result.mark}`)}
          {view.result.comment && <p className="mt-1">{view.result.comment}</p>}
        </Alert>
      )}

      <Card className="mb-4">
        <CardHeader title={view.attempts.length ? t("assignments.submit.titleAgain") : t("assignments.submit.title")} />
        <div className="p-4 sm:p-5">
          {view.canSubmit ? (
            <SubmitForm slug={slug} assessmentId={a.id} willBeLate={view.willBeLate} resubmit={view.attempts.length > 0} />
          ) : (
            <Alert tone="info">{t(view.closedReason ?? "assignments.error.closed")}</Alert>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title={t("assignments.history")} />
        {view.attempts.length === 0 ? (
          <EmptyState icon={History} title={t("assignments.noAttempts")} />
        ) : (
          <ol className="divide-y divide-line">
            {view.attempts.map((x) => (
              <li key={x.id} className="px-4 py-3 sm:px-5">
                <Attempt a={x} slug={slug} t={t} locale={locale} tz={tz} />
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}

function StaffView({ slug, view, t, locale, tz }: { slug: string; view: SubmissionsView; t: TFn; locale: Locale; tz: string }) {
  const a = view.assignment;
  const gradebookHref = `/w/${slug}/gradebook/assessment/${a.id}`;
  const submitted = view.learners.filter((l) => l.attempts.length).length;
  return (
    <>
      <PageHeader
        back={{ href: `/w/${slug}/assignments`, label: t("assignments.title") }}
        title={a.title}
        description={`${sectionTitle({ name: a.section_name, course_name: a.course_name })} · ${a.due_at ? t("assignments.due", { time: fmtDateTime(locale, a.due_at, tz) }) : t("assignments.noDue")}`}
        actions={
          <LinkButton href={gradebookHref} variant={view.canMark ? "primary" : "secondary"} size="sm">
            {view.canMark ? t("assignments.markInGradebook") : t("assignments.openGradebook")}
          </LinkButton>
        }
      />
      <p className="mb-4 text-sm text-ink-muted">{t("assignments.staffSummary", { submitted, total: view.learners.length })}</p>
      {view.learners.length === 0 ? (
        <Card>
          <EmptyState icon={FileText} title={t("assignments.noLearners")} />
        </Card>
      ) : (
        <ul className="space-y-3">
          {view.learners.map((l) => {
            const [latest, ...older] = l.attempts;
            return (
              <li key={l.person_id} id={`sub-${l.person_id}`} className="scroll-mt-20">
                <Card>
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <h2 className="font-medium break-words">{l.display_name}</h2>
                      <p className="text-xs text-ink-muted">
                        {l.student_number}
                        {!l.onRoster && ` · ${t("gradebook.section.left")}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SubmissionBadge status={l.status} t={t} />
                      <span className="text-sm tabular-nums">
                        {l.result ? (l.result.mark === "graded" ? t("assignments.marked", { score: fmtNum(l.result.score) }) : t(`gradebook.mark.${l.result.mark}`)) : t("assignments.notMarked")}
                      </span>
                    </div>
                  </div>
                  <div className="px-4 py-3 sm:px-5">
                    {latest ? <Attempt a={latest} slug={slug} t={t} locale={locale} tz={tz} /> : <p className="text-sm text-ink-muted">{t("assignments.nothingYet")}</p>}
                    {older.length > 0 && (
                      <details className="mt-3">
                        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700">{t("assignments.earlier", { count: older.length })}</summary>
                        <ol className="mt-2 space-y-3 border-l-2 border-line pl-3">
                          {older.map((x) => (
                            <li key={x.id}>
                              <Attempt a={x} slug={slug} t={t} locale={locale} tz={tz} />
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
