// One section's gradebook: assessments, a learner summary with the running weighted percentage
// and band, the full grid on wider screens, and (for teachers/managers) a new-assessment form.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardList, Plus, Users } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, SelectField, SubmitButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getSectionGradebook, type SectionGradebook } from "@/server/services/gradebook";
import { schemeChoices } from "@/server/services/grading";
import { listPeriods } from "@/server/services/academics";
import { fmtDate, isUuid } from "../../attendance/format";
import { AssessmentForm } from "../assessment-form";
import { assignSectionSchemeAction } from "../actions";
import { PassBadge, StatusBadge, fmtNum, fmtPct, hasKhmer, sectionTitle } from "../ui";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.title") };
}

export default async function SectionGradebookPage({ params }: { params: Promise<{ slug: string; sectionId: string }> }) {
  const { slug, sectionId } = await params;
  if (!isUuid(sectionId)) notFound();
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  let gb: SectionGradebook;
  try {
    gb = await getSectionGradebook(ctx, sectionId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const { section: s, scheme, access, assessments, learners } = gb;
  const base = `/w/${slug}/gradebook`;
  const canPickScheme =
    (can(ctx, "academics.manage") && inCampusScope(ctx, "academics.manage", s.campus_id)) || (can(ctx, "grading.manage") && inCampusScope(ctx, "grading.manage", s.campus_id));
  const [choices, periods] = await Promise.all([
    canPickScheme ? schemeChoices(ctx).catch(() => []) : Promise.resolve([]),
    access.enter ? listPeriods(ctx).catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader back={{ href: base, label: t("gradebook.title") }} title={sectionTitle(s)} description={`${s.campus_name} · ${t("gradebook.section.intro")}`} />

      <Card className="mb-5">
        <CardHeader title={t("gradebook.section.scheme")} description={scheme ? scheme.name : t("gradebook.section.noScheme")} />
        <div className="space-y-3 p-4 sm:p-5">
          {scheme ? (
            <ul className="flex flex-wrap gap-2 text-sm" aria-label={t("gradebook.schemes.bands")}>
              {scheme.bands.map((b) => (
                <li key={b.label} className="rounded-lg border border-line px-2.5 py-1 tabular-nums">
                  <strong>{b.label}</strong> ≥ {fmtNum(b.minPercent)}%{b.gradePoints !== null ? ` · ${fmtNum(b.gradePoints)}` : ""}
                  {!b.isPassing && <span className="text-ink-muted"> · {t("gradebook.schemes.notPassing")}</span>}
                </li>
              ))}
              {scheme.bands.length === 0 && <li className="text-ink-muted">{t("gradebook.section.passPercent", { pct: fmtNum(scheme.passPercent) })}</li>}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">{t("gradebook.section.noSchemeBody")}</p>
          )}
          {canPickScheme && choices.length > 0 && (
            <ActionForm action={assignSectionSchemeAction} successMessage={t("gradebook.section.schemeSaved")} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="sectionId" value={s.id} />
              <SelectField
                name="schemeId"
                label={t("gradebook.section.useScheme")}
                className="min-w-56 flex-1"
                defaultValue={s.grading_scheme_id ?? ""}
                placeholder={t("gradebook.section.useDefault")}
                options={choices.map((c) => ({ value: c.id, label: c.isDefault ? `${c.name} (${t("gradebook.schemes.default")})` : c.name }))}
              />
              <SubmitButton variant="secondary">{t("common.save")}</SubmitButton>
            </ActionForm>
          )}
        </div>
      </Card>

      <Card className="mb-5">
        <CardHeader title={t("gradebook.section.assessments")} />
        {assessments.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("gradebook.section.noAssessments")} body={access.enter ? t("gradebook.section.noAssessmentsBody") : undefined} />
        ) : (
          <ul className="divide-y divide-line">
            {assessments.map((a) => (
              <li key={a.id}>
                <Link href={`${base}/assessment/${a.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block font-medium break-words text-ink">{a.title}</span>
                    <span className="block text-xs text-ink-muted">
                      {t(`gradebook.kind.${a.kind}`)}
                      {a.assessment_date ? ` · ${fmtDate(locale, a.assessment_date)}` : ""} · {t("gradebook.assessment.maxShort", { max: fmtNum(a.max_score) })} ·{" "}
                      {t("gradebook.assessment.weightShort", { weight: fmtNum(a.weight) })}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {a.accepts_submissions && <Badge tone="brand">{t("gradebook.assessment.assignment")}</Badge>}
                    <StatusBadge status={a.results_status} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mb-5">
        <CardHeader title={t("gradebook.section.learners")} description={t("gradebook.section.runningNote")} />
        {learners.length === 0 ? (
          <EmptyState icon={Users} title={t("gradebook.section.noLearners")} />
        ) : (
          <>
            {/* Small screens: one line per learner. */}
            <ul className="divide-y divide-line md:hidden">
              {learners.map((l) => (
                <li key={l.person_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block font-medium break-words">{l.display_name}</span>
                    {l.local_name && (
                      <span className="block text-sm break-words" lang={hasKhmer(l.local_name) ? "km" : undefined}>
                        {l.local_name}
                      </span>
                    )}
                    <span className="block text-xs text-ink-muted">
                      {l.student_number}
                      {!l.onRoster && ` · ${t("gradebook.section.left")}`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 tabular-nums">
                    <strong>{fmtPct(l.percent)}</strong>
                    {l.band && <Badge tone="navy">{l.band}</Badge>}
                  </span>
                </li>
              ))}
            </ul>
            {/* Wider screens: the full grid. */}
            <div className="hidden md:block">
              <Table caption={t("gradebook.section.gridCaption")}>
                <thead>
                  <tr>
                    <Th>{t("gradebook.section.learner")}</Th>
                    {assessments.map((a) => (
                      <Th key={a.id} className="text-right">
                        <Link href={`${base}/assessment/${a.id}`} className="normal-case text-brand-700 hover:underline">
                          {a.title}
                        </Link>
                        <span className="block font-normal normal-case">/ {fmtNum(a.max_score)}</span>
                      </Th>
                    ))}
                    <Th className="text-right">{t("gradebook.section.weighted")}</Th>
                    <Th>{t("gradebook.section.band")}</Th>
                    <Th>{t("gradebook.section.pass")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {learners.map((l) => (
                    <tr key={l.person_id}>
                      <Td>
                        <span className="font-medium">{l.display_name}</span>
                        <span className="block text-xs text-ink-muted">
                          {l.student_number}
                          {!l.onRoster && ` · ${t("gradebook.section.left")}`}
                        </span>
                      </Td>
                      {assessments.map((a) => {
                        const c = l.cells[a.id];
                        return (
                          <Td key={a.id} className="text-right tabular-nums">
                            {!c ? <span className="text-ink-muted">—</span> : c.mark === "graded" ? fmtNum(c.score) : <span className="text-xs">{t(`gradebook.mark.${c.mark}`)}</span>}
                          </Td>
                        );
                      })}
                      <Td className="text-right font-semibold tabular-nums">{fmtPct(l.percent)}</Td>
                      <Td>{l.band ?? "—"}</Td>
                      <Td>
                        <PassBadge passed={l.passed} t={t} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>

      {access.enter && !s.archived_at && (
        <Card>
          <CardHeader
            title={
              <span className="inline-flex items-center gap-2">
                <Plus aria-hidden className="h-4 w-4" />
                {t("gradebook.assessment.new")}
              </span>
            }
          />
          <div className="p-4 sm:p-5">
            <AssessmentForm
              slug={slug}
              sectionId={s.id}
              periods={periods.map((p) => ({ id: p.id, name: p.name }))}
              assignmentsEnabled={moduleEnabled(ctx, "assignments")}
              redirectBase={`${base}/assessment`}
            />
          </div>
        </Card>
      )}
    </>
  );
}
