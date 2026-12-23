import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, Users } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { moduleEnabled } from "@/server/access/context";
import { sectionGrid } from "@/server/services/competencies";
import { intlLocale } from "@/lib/i18n";
import { firstParam, fmtDate } from "../../classes/labels";
import { recordOutcomeAction } from "../actions";
import { OutcomeBadge } from "../outcome-badge";

export const metadata = { title: "Competency record sheet" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function CompetencyGridPage({ params, searchParams }: { params: Promise<{ slug: string; sectionId: string }>; searchParams: SP }) {
  const { slug, sectionId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/competencies`;
  if (!moduleEnabled(ctx, "competencies") || !/^[0-9a-f-]{36}$/i.test(sectionId)) notFound();

  let grid;
  try {
    grid = await sectionGrid(ctx, sectionId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const outcome = (personId: string, competencyId: string) => grid.outcomes.find((o) => o.person_id === personId && o.competency_id === competencyId);
  const preLearner = firstParam(sp.learner) ?? "";
  const preCompetency = firstParam(sp.competency) ?? "";
  const recordHref = (personId: string, competencyId: string) => `?learner=${personId}&competency=${competencyId}#record-title`;
  const total = grid.competencies.length;

  return (
    <>
      <PageHeader
        title={grid.section.name}
        description={[grid.section.program_name, grid.section.course_name].filter(Boolean).join(" · ")}
        back={{ href: base, label: t("competencies.title") }}
      />
      <div className="space-y-5">
        {!grid.canRecord && <Alert>{t("competencies.grid.readOnly")}</Alert>}
        <Card aria-labelledby="grid-title">
          <CardHeader id="grid-title" title={t("competencies.grid.title")} />
          {grid.competencies.length === 0 ? (
            <EmptyState icon={Award} title={t("competencies.grid.noCompetencies")} />
          ) : grid.learners.length === 0 ? (
            <EmptyState icon={Users} title={t("competencies.grid.noLearners")} />
          ) : (
            <>
              {/* Phones: one card per learner. */}
              <ul className="divide-y divide-line md:hidden">
                {grid.learners.map((l) => (
                  <li key={l.person_id} className="px-4 py-3">
                    <details>
                      <summary className="flex min-h-10 cursor-pointer flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ink">{l.display_name}</span>
                        <span className="text-sm text-ink-muted">{t("competencies.progress.of", { done: l.competent, total })}</span>
                      </summary>
                      <ul className="mt-2 space-y-2">
                        {grid.competencies.map((c) => {
                          const o = outcome(l.person_id, c.id);
                          return (
                            <li key={c.id} className="rounded-lg border border-line p-2 text-sm">
                              <p className="text-ink">
                                {c.code && <span className="mr-1 text-ink-muted">{c.code}</span>}
                                {c.title}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                <OutcomeBadge outcome={o?.outcome} t={t} />
                                {o && <span className="text-xs text-ink-muted">{fmtDate(o.assessed_on, locale)}</span>}
                                {grid.canRecord && (
                                  <Link href={recordHref(l.person_id, c.id)} className="inline-flex min-h-10 items-center text-sm font-medium text-brand-700 hover:underline">
                                    {t("competencies.grid.record")}
                                  </Link>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      <Link href={`${base}/learner/${l.person_id}`} className="mt-2 inline-flex min-h-10 items-center text-sm text-brand-700 hover:underline">
                        {t("competencies.grid.progress")}
                      </Link>
                    </details>
                  </li>
                ))}
              </ul>
              {/* Wider screens: learners × competencies. */}
              <div className="hidden md:block">
                <Table caption={t("competencies.grid.caption")}>
                  <thead>
                    <tr>
                      <Th className="sticky left-0 z-10">{t("competencies.grid.learner")}</Th>
                      {grid.competencies.map((c) => (
                        <Th key={c.id} className="min-w-36 normal-case tracking-normal" title={c.title}>
                          <span className="block">{c.code ?? ""}</span>
                          <span className="block font-normal">{c.title}</span>
                        </Th>
                      ))}
                      <Th>{t("competencies.grid.summary")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {grid.learners.map((l) => (
                      <tr key={l.person_id}>
                        <Td className="sticky left-0 z-10 bg-white">
                          <Link href={`${base}/learner/${l.person_id}`} className="font-medium text-brand-700 hover:underline">
                            {l.display_name}
                          </Link>
                          <span className="block text-xs text-ink-muted">{l.student_number}</span>
                        </Td>
                        {grid.competencies.map((c) => {
                          const o = outcome(l.person_id, c.id);
                          return (
                            <Td key={c.id}>
                              <OutcomeBadge outcome={o?.outcome} t={t} />
                              {o && <span className="mt-1 block text-xs text-ink-muted">{fmtDate(o.assessed_on, locale)}</span>}
                              {grid.canRecord && (
                                <Link href={recordHref(l.person_id, c.id)} className="mt-1 inline-flex min-h-10 items-center text-xs font-medium text-brand-700 hover:underline">
                                  {t("competencies.grid.record")}
                                  <span className="sr-only">
                                    {" "}
                                    {l.display_name} — {c.title}
                                  </span>
                                </Link>
                              )}
                            </Td>
                          );
                        })}
                        <Td className="whitespace-nowrap tabular-nums">{t("competencies.progress.of", { done: l.competent, total })}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </>
          )}
        </Card>

        {grid.canRecord && grid.competencies.length > 0 && grid.learners.length > 0 && (
          <Card aria-labelledby="record-title">
            <CardHeader id="record-title" title={t("competencies.record.title")} description={t("competencies.record.intro")} />
            <div className="p-4 sm:p-5">
              <ActionForm action={recordOutcomeAction} successMessage={t("competencies.record.saved")} className="space-y-4" key={`${preLearner}-${preCompetency}`}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="sectionId" value={sectionId} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField
                    name="personId"
                    required
                    label={t("competencies.record.learner")}
                    options={grid.learners.map((l) => ({ value: l.person_id, label: `${l.display_name} (${l.student_number})` }))}
                    placeholder="—"
                    defaultValue={grid.learners.some((l) => l.person_id === preLearner) ? preLearner : ""}
                  />
                  <SelectField
                    name="competencyId"
                    required
                    label={t("competencies.record.competency")}
                    options={grid.competencies.map((c) => ({ value: c.id, label: [c.code, c.title].filter(Boolean).join(" ") }))}
                    placeholder="—"
                    defaultValue={grid.competencies.some((c) => c.id === preCompetency) ? preCompetency : ""}
                  />
                </div>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-ink">
                    {t("competencies.record.outcome")}
                    <span className="text-danger" aria-hidden>
                      {" "}
                      *
                    </span>
                  </legend>
                  <div className="flex flex-wrap gap-3">
                    {(["competent", "not_yet_competent"] as const).map((o) => (
                      <label key={o} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-sm has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50">
                        <input type="radio" name="outcome" value={o} required className="h-4 w-4 accent-brand-700" />
                        {t(`competencies.outcome.${o}`)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <TextareaField name="evidence" maxLength={2000} label={t("competencies.record.evidence")} hint={t("competencies.record.evidenceHint")} />
                <TextField name="assessedOn" type="date" required max={ctx.today} label={t("competencies.record.assessedOn")} defaultValue={ctx.today} className="sm:max-w-xs" />
                <SubmitButton>{t("competencies.record.save")}</SubmitButton>
              </ActionForm>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
