// One promotion run: review and save decisions, then apply once. Applied runs show what changed;
// the old enrollments stay in each learner's history.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listPrograms } from "@/server/services/academics";
import { getPromotionRun, promotionSections } from "@/server/services/progression";
import { addDays } from "@/lib/dates";
import { intlLocale } from "@/lib/i18n";
import { applyRunAction, cancelRunAction } from "../../actions";
import { DecisionsTable } from "../../client";
import { RunStatusBadge, fmtDate, fmtDateTime } from "../../parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.promotion.runTitle") };
}

export default async function PromotionRunPage({ params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression") || !can(ctx, "progression.manage")) notFound();
  let view: Awaited<ReturnType<typeof getPromotionRun>>;
  try {
    view = await getPromotionRun(ctx, runId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const { run, decisions } = view;
  const base = `/w/${slug}/progression`;
  const tz = ctx.institution.timezone;
  const counts = decisions.reduce<Record<string, number>>((a, d) => ((a[d.decision] = (a[d.decision] ?? 0) + 1), a), {});

  return (
    <>
      <PageHeader
        title={t("progression.promotion.runHeading", { section: run.from_section_name })}
        description={t("progression.promotion.runIntro")}
        back={{ href: `${base}/promotion`, label: t("progression.promotion.title") }}
        actions={<RunStatusBadge status={run.status} t={t} />}
      />

      <Card className="mb-5">
        <div className="p-4 sm:p-5">
          <DefList
            items={[
              [t("progression.promotion.from"), run.from_section_name],
              [t("progression.promotion.effective"), fmtDate(run.effective_date, locale)],
              [t("progression.promotion.oldEnd"), fmtDate(addDays(run.effective_date, -1), locale)],
              [t("progression.promotion.toPeriod"), run.to_period_name ?? "—"],
              [t("progression.promotion.createdBy"), `${run.created_by_name ?? "—"} · ${fmtDateTime(run.created_at, locale, tz)}`],
              ...(run.applied_at ? ([[t("progression.promotion.appliedBy"), `${run.applied_by_name ?? "—"} · ${fmtDateTime(run.applied_at, locale, tz)}`]] as [string, string][]) : []),
              [
                t("progression.promotion.summary"),
                <span key="c" className="flex flex-wrap gap-1.5">
                  {(["promote", "repeat", "graduate", "withdraw", "hold"] as const)
                    .filter((k) => counts[k])
                    .map((k) => (
                      <Badge key={k}>{`${t(`progression.decision.${k}`)}: ${counts[k]}`}</Badge>
                    ))}
                </span>,
              ],
            ]}
          />
          {run.note && <p className="mt-3 whitespace-pre-line break-words text-sm">{run.note}</p>}
        </div>
      </Card>

      {run.status === "draft" ? (
        <DraftRun slug={slug} view={view} t={t} />
      ) : (
        <Card>
          <CardHeader title={t("progression.promotion.decisions")} description={run.status === "applied" ? t("progression.promotion.appliedInfo") : t("progression.promotion.cancelledInfo")} />
          <ul className="divide-y divide-line">
            {decisions.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                <span className="min-w-0">
                  <Link href={`${base}/transcripts/${d.person_id}`} className="block break-words font-medium text-brand-800 hover:underline">
                    {d.display_name}
                  </Link>
                  <span className="font-mono text-xs text-ink-muted">{d.student_number}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={d.decision === "hold" ? "neutral" : d.decision === "graduate" ? "brand" : d.decision === "withdraw" ? "warn" : "navy"}>{t(`progression.decision.${d.decision}`)}</Badge>
                  {d.target_section_name && <span>→ {d.target_section_name}</span>}
                  {d.target_program_name && <span className="text-ink-muted">({d.target_program_name})</span>}
                </span>
                {d.note && <p className="w-full break-words text-xs text-ink-muted">{d.note}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

async function DraftRun({ slug, view, t }: { slug: string; view: Awaited<ReturnType<typeof getPromotionRun>>; t: Awaited<ReturnType<typeof getT>> }) {
  const ctx = await getWorkspace(slug);
  const [sections, programs] = await Promise.all([promotionSections(ctx), listPrograms(ctx)]);
  const { run, decisions, capacityWarnings, missingTargets } = view;
  const sectionOpts = sections.map((s) => ({ value: s.id, label: [s.name, s.period_name].filter(Boolean).join(" · ") }));
  const programOpts = programs.map((p) => ({ value: p.id, label: p.name }));
  return (
    <>
      <Card className="mb-5">
        <CardHeader title={t("progression.promotion.decisions")} description={t("progression.promotion.decisionsIntro")} />
        <DecisionsTable
          slug={slug}
          runId={run.id}
          sections={sectionOpts}
          programs={programOpts}
          decisions={decisions.map((d) => ({
            personId: d.person_id,
            name: d.display_name,
            studentNumber: d.student_number,
            passed: d.passed,
            decision: d.decision,
            targetSectionId: d.target_section_id,
            targetProgramId: d.target_program_id,
            note: d.note,
          }))}
        />
      </Card>

      <Card>
        <CardHeader title={t("progression.promotion.applyTitle")} description={t("progression.promotion.applyIntro")} />
        <div className="space-y-3 p-4 sm:p-5">
          {capacityWarnings.map((w) => (
            <Alert key={w.sectionId} tone="warning">
              {t("progression.promotion.capacityWarning", { section: w.name, after: w.after, capacity: w.capacity })}
            </Alert>
          ))}
          {missingTargets > 0 && <Alert tone="error">{t("progression.promotion.missingTargets", { n: missingTargets })}</Alert>}
          <p className="text-sm text-ink-muted">{t("progression.promotion.saveFirst")}</p>
          <p className="text-sm text-ink-muted">{t("progression.promotion.accessNote")}</p>
          <div className="flex flex-wrap gap-3">
            <ActionForm action={applyRunAction} confirm={t("progression.promotion.applyConfirm", { n: decisions.length })} successMessage={t("progression.promotion.appliedDone")}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="runId" value={run.id} />
              <SubmitButton>{t("progression.promotion.apply")}</SubmitButton>
            </ActionForm>
            <ActionForm action={cancelRunAction} confirm={t("progression.promotion.cancelConfirm")}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="runId" value={run.id} />
              <SubmitButton variant="secondary">{t("progression.promotion.cancel")}</SubmitButton>
            </ActionForm>
          </div>
        </div>
      </Card>
    </>
  );
}
