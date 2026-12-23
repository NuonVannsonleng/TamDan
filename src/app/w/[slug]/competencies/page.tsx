import Link from "next/link";
import { Archive, Award, ChevronRight, ShieldOff, Users } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listCourses, listPrograms } from "@/server/services/academics";
import { competencySections, guardianLearners, listFramework, type CompetencyRow } from "@/server/services/competencies";
import { archiveCompetencyAction, createCompetencyAction, updateCompetencyAction } from "./actions";

export const metadata = { title: "Competencies" };

export default async function CompetenciesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/competencies`;

  if (!moduleEnabled(ctx, "competencies")) {
    return (
      <>
        <PageHeader title={t("competencies.title")} />
        <Card>
          <EmptyState icon={ShieldOff} title={t("competencies.moduleOff")} body={t("competencies.moduleOffBody")} />
        </Card>
      </>
    );
  }

  const isManager = can(ctx, "academics.manage");
  const [framework, courses, programs, sections, learners] = await Promise.all([
    isManager ? listFramework(ctx, { includeArchived: true }) : Promise.resolve([] as CompetencyRow[]),
    isManager ? listCourses(ctx) : Promise.resolve([]),
    isManager ? listPrograms(ctx) : Promise.resolve([]),
    competencySections(ctx),
    guardianLearners(ctx),
  ]);
  const showSections = can(ctx, "grades.view") || (can(ctx, "grades.enter") && ctx.teachingSectionIds.length > 0);
  const nothing = !isManager && !showSections && !ctx.isStudent && learners.length === 0;

  // Group the framework by module (course) or trade (program).
  const groups = new Map<string, { label: string; items: CompetencyRow[] }>();
  for (const c of framework) {
    const key = c.course_id ? `course:${c.course_id}` : `program:${c.program_id}`;
    const label = c.course_id ? t("competencies.framework.course", { name: c.course_name ?? "" }) : t("competencies.framework.program", { name: c.program_name ?? "" });
    if (!groups.has(key)) groups.set(key, { label, items: [] });
    groups.get(key)!.items.push(c);
  }
  const scopeOptions = [
    ...programs.map((p) => ({ value: `program:${p.id}`, label: t("competencies.framework.program", { name: p.name }) })),
    ...courses.map((c) => ({ value: `course:${c.id}`, label: t("competencies.framework.course", { name: [c.code, c.name].filter(Boolean).join(" ") }) })),
  ];

  return (
    <>
      <PageHeader title={t("competencies.title")} description={t("competencies.intro")} />
      <div className="space-y-5">
        {nothing && (
          <Card>
            <EmptyState icon={ShieldOff} title={t("competencies.noAccess")} body={t("competencies.noAccessBody")} />
          </Card>
        )}

        {ctx.isStudent && (
          <Card>
            <CardHeader
              title={t("competencies.progress.my")}
              actions={
                <LinkButton href={`${base}/learner/${ctx.personId}`} size="sm">
                  {t("competencies.progress.open")}
                </LinkButton>
              }
            />
          </Card>
        )}

        {learners.length > 0 && (
          <Card aria-labelledby="guardian-title">
            <CardHeader id="guardian-title" title={t("competencies.progress.guardian")} />
            <ul className="divide-y divide-line">
              {learners.map((l) => (
                <li key={l.person_id}>
                  <Link href={`${base}/learner/${l.person_id}`} className="flex min-h-12 items-center justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                    <span className="font-medium text-ink">{l.display_name}</span>
                    <span className="flex items-center gap-1 text-sm text-brand-700">
                      {t("competencies.progress.view")}
                      <ChevronRight aria-hidden className="h-4 w-4" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {showSections && (
          <Card aria-labelledby="sections-title">
            <CardHeader id="sections-title" title={can(ctx, "grades.view") ? t("competencies.sections.title") : t("competencies.sections.mine")} />
            {sections.length === 0 ? (
              <EmptyState icon={Award} title={t("competencies.sections.empty")} />
            ) : (
              <ul className="divide-y divide-line">
                {sections.map((s) => (
                  <li key={s.id}>
                    <Link href={`${base}/${s.id}`} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                      <span className="min-w-0">
                        <span className="block font-medium text-ink">{s.name}</span>
                        <span className="block text-sm text-ink-muted">{[s.program_name, s.course_name, s.campus_name].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge icon={Users}>{t("competencies.sections.learners", { n: s.learners })}</Badge>
                        <Badge tone="brand" icon={Award}>
                          {t("competencies.sections.count", { n: s.competencies })}
                        </Badge>
                        <ChevronRight aria-hidden className="h-4 w-4 text-ink-muted" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {isManager && (
          <Card aria-labelledby="framework-title">
            <CardHeader id="framework-title" title={t("competencies.framework.title")} description={t("competencies.framework.intro")} />
            {groups.size === 0 ? (
              <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("competencies.framework.empty")}</p>
            ) : (
              <div className="divide-y divide-line">
                {[...groups.entries()].map(([key, g]) => (
                  <section key={key} className="px-4 py-4 sm:px-5" aria-label={g.label}>
                    <h3 className="mb-2 text-sm font-semibold text-ink">{g.label}</h3>
                    <ol className="space-y-2">
                      {g.items.map((c) => (
                        <li key={c.id} className="rounded-lg border border-line p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-ink">
                                {c.code && <span className="mr-1 text-ink-muted">{c.code}</span>}
                                {c.title}
                              </p>
                              {c.description && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink-muted">{c.description}</p>}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {c.archived_at && (
                                <Badge icon={Archive}>{t("competencies.framework.archived")}</Badge>
                              )}
                              <ActionButton
                                action={archiveCompetencyAction}
                                hidden={{ slug, id: c.id, archived: c.archived_at ? "0" : "1" }}
                                confirm={c.archived_at ? undefined : t("competencies.framework.archiveConfirm")}
                              >
                                {c.archived_at ? t("competencies.framework.restore") : t("competencies.framework.archive")}
                              </ActionButton>
                            </div>
                          </div>
                          {!c.archived_at && (
                            <details className="mt-1">
                              <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("competencies.framework.edit")}</summary>
                              <ActionForm action={updateCompetencyAction} successMessage={t("competencies.framework.saved")} className="mt-2 space-y-3">
                                <input type="hidden" name="slug" value={slug} />
                                <input type="hidden" name="id" value={c.id} />
                                <div className="grid gap-3 sm:grid-cols-[8rem_1fr_6rem]">
                                  <TextField name="code" maxLength={30} label={t("competencies.framework.code")} defaultValue={c.code ?? ""} />
                                  <TextField name="title" required maxLength={200} label={t("competencies.framework.name")} defaultValue={c.title} />
                                  <TextField name="sort" type="number" min={0} label={t("competencies.framework.sort")} defaultValue={String(c.sort)} />
                                </div>
                                <TextareaField name="description" maxLength={2000} label={t("competencies.framework.description")} defaultValue={c.description ?? ""} />
                                <SubmitButton size="sm">{t("competencies.framework.save")}</SubmitButton>
                              </ActionForm>
                            </details>
                          )}
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>
            )}
            <div className="border-t border-line p-4 sm:p-5">
              {scopeOptions.length === 0 ? (
                <p className="text-sm text-ink-muted">{t("competencies.framework.noScope")}</p>
              ) : (
                <ActionForm action={createCompetencyAction} successMessage={t("competencies.framework.added")} resetOnSuccess className="space-y-4">
                  <input type="hidden" name="slug" value={slug} />
                  <SelectField name="scope" required label={t("competencies.framework.scope")} options={scopeOptions} placeholder="—" />
                  <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
                    <TextField name="code" maxLength={30} label={t("competencies.framework.code")} />
                    <TextField name="title" required maxLength={200} label={t("competencies.framework.name")} />
                  </div>
                  <TextareaField name="description" maxLength={2000} label={t("competencies.framework.description")} />
                  <SubmitButton>{t("competencies.framework.add")}</SubmitButton>
                </ActionForm>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
