// Finalize one section: preview what would be written (published assessments only), confirm, and
// see every result row including superseded and withdrawn ones. Also: manual entries and bulk
// report-card drafts for the section's learners.
import { notFound } from "next/navigation";
import { AlertTriangle, History, Users } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listPeriods } from "@/server/services/academics";
import { previewFinalize, sectionResults } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { finalizeAction, generateSectionCardsAction, manualResultAction, withdrawResultAction } from "../../actions";
import { PassBadge, ResultStatusBadge, credits, fmtDate, fmtDateTime, n2, pct } from "../../parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.finalize.title") };
}

export default async function SectionFinalizePage({ params }: { params: Promise<{ slug: string; sectionId: string }> }) {
  const { slug, sectionId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression") || !can(ctx, "progression.manage")) notFound();

  let preview: Awaited<ReturnType<typeof previewFinalize>>;
  let results: Awaited<ReturnType<typeof sectionResults>>;
  try {
    [preview, results] = await Promise.all([previewFinalize(ctx, sectionId), sectionResults(ctx, sectionId)]);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const s = preview.section;
  const periods = (await listPeriods(ctx)).filter((p) => s.period_id && (p.id === s.period_id || p.parent_id === s.period_id));
  const title = s.course_name ? `${s.course_code ? `${s.course_code} · ` : ""}${s.course_name} — ${s.name}` : s.name;
  const base = `/w/${slug}/progression`;
  const tz = ctx.institution.timezone;
  const byPerson = new Map<string, typeof results>();
  for (const r of results) byPerson.set(r.person_id, [...(byPerson.get(r.person_id) ?? []), r]);

  return (
    <>
      <PageHeader title={title} description={[s.period_name, s.campus_name].filter(Boolean).join(" · ")} back={{ href: base, label: t("progression.title") }} />

      <Card className="mb-5">
        <CardHeader
          title={t("progression.finalize.previewTitle")}
          description={preview.scheme ? t("progression.finalize.scheme", { name: preview.scheme.name, pass: preview.scheme.passPercent }) : undefined}
        />
        <div className="space-y-3 p-4 sm:p-5">
          {!preview.scheme && <Alert tone="error">{t("progression.finalize.noScheme")}</Alert>}
          <p className="text-sm">{t("progression.finalize.counts", { published: preview.published, unpublished: preview.unpublished })}</p>
          {preview.unpublished > 0 && <Alert tone="warning">{t("progression.finalize.unpublishedWarning", { n: preview.unpublished })}</Alert>}
          {preview.noResults > 0 && <Alert tone="info">{t("progression.finalize.noResultsInfo", { n: preview.noResults })}</Alert>}
        </div>
        {preview.lines.length === 0 ? (
          <EmptyState icon={Users} title={t("progression.finalize.noLearners")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <caption className="sr-only">{t("progression.finalize.previewTitle")}</caption>
              <thead>
                <tr className="bg-surface text-xs uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="border-b border-line px-4 py-2.5">{t("progression.col.learner")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5 text-right">{t("progression.col.counted")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5 text-right">{t("progression.col.percent")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5">{t("progression.col.band")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5 text-right">{t("progression.col.points")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5">{t("progression.col.result")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5 text-right">{t("progression.col.credits")}</th>
                  <th scope="col" className="border-b border-line px-3 py-2.5">{t("progression.col.change")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.lines.map((l) => (
                  <tr key={l.personId}>
                    <th scope="row" className="border-b border-line px-4 py-3 text-left font-medium">
                      <span className="break-words">{l.displayName}</span>
                      <span className="block font-mono text-xs font-normal text-ink-muted">{l.studentNumber}</span>
                      {l.leftOn && <span className="block text-xs font-normal text-ink-muted">{t("progression.finalize.leftOn", { date: fmtDate(l.leftOn, locale) })}</span>}
                    </th>
                    <td className="border-b border-line px-3 py-3 text-right tabular-nums">{l.counted}</td>
                    <td className="border-b border-line px-3 py-3 text-right tabular-nums">{pct(l.percent)}</td>
                    <td className="border-b border-line px-3 py-3">{l.band ?? "—"}</td>
                    <td className="border-b border-line px-3 py-3 text-right tabular-nums">{n2(l.gradePoints)}</td>
                    <td className="border-b border-line px-3 py-3"><PassBadge passed={l.passed} t={t} /></td>
                    <td className="border-b border-line px-3 py-3 text-right tabular-nums">{l.creditsAttempted === null ? "—" : `${credits(l.creditsEarned)} / ${credits(l.creditsAttempted)}`}</td>
                    <td className="border-b border-line px-3 py-3">
                      {l.percent === null ? (
                        <Badge tone="warn" icon={AlertTriangle}>{t("progression.finalize.noResults")}</Badge>
                      ) : l.changes ? (
                        <Badge tone="navy">{l.current ? t("progression.finalize.willSupersede", { old: pct(l.current.percent) }) : t("progression.finalize.new")}</Badge>
                      ) : (
                        <Badge>{t(l.current && l.current.source !== "computed" ? "progression.finalize.manualKept" : "progression.finalize.unchanged")}</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {preview.scheme && preview.toWrite > 0 && (
          <ActionForm action={finalizeAction} className="border-t border-line p-4 sm:p-5" confirm={t("progression.finalize.confirm", { n: preview.toWrite })} successMessage={t("progression.finalize.done")}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="sectionId" value={s.id} />
            <input type="hidden" name="fingerprint" value={preview.fingerprint} />
            <SubmitButton>{t("progression.finalize.submit", { n: preview.toWrite })}</SubmitButton>
            <p className="mt-2 text-xs text-ink-muted">{t("progression.finalize.submitHint")}</p>
          </ActionForm>
        )}
        {preview.scheme && preview.toWrite === 0 && preview.lines.length > 0 && <p className="border-t border-line px-4 py-3 text-sm text-ink-muted sm:px-5">{t("progression.finalize.upToDate")}</p>}
      </Card>

      {periods.length > 0 && (
        <Card className="mb-5">
          <CardHeader title={t("progression.cards.bulkTitle")} description={t("progression.cards.bulkIntro")} />
          <ActionForm action={generateSectionCardsAction} className="flex flex-wrap items-end gap-3 p-4 sm:p-5" successMessage={t("progression.cards.bulkDone")}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="sectionId" value={s.id} />
            <SelectField name="periodId" label={t("progression.filters.period")} required defaultValue={s.period_id ?? undefined} options={periods.map((p) => ({ value: p.id, label: p.parent_id === s.period_id ? `— ${p.name}` : p.name }))} className="min-w-48" />
            <SubmitButton variant="secondary">{t("progression.cards.bulkSubmit")}</SubmitButton>
          </ActionForm>
        </Card>
      )}

      <Card className="mb-5">
        <CardHeader title={t("progression.results.title")} description={t("progression.results.intro")} />
        {results.length === 0 ? (
          <EmptyState icon={History} title={t("progression.results.empty")} />
        ) : (
          <ul className="divide-y divide-line">
            {[...byPerson.values()].map((rows) => (
              <li key={rows[0].person_id} className="px-4 py-3 sm:px-5">
                <h3 className="break-words font-medium">
                  {rows[0].display_name} <span className="font-mono text-xs font-normal text-ink-muted">{rows[0].student_number}</span>
                </h3>
                <ol className="mt-1 space-y-2">
                  {rows.map((r) => (
                    <li key={r.id} className="text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <ResultStatusBadge status={r.status} t={t} />
                        <span className="tabular-nums">{pct(r.percent)}</span>
                        <span>{r.band_label ?? "—"}</span>
                        <PassBadge passed={r.passed} t={t} />
                        {r.source !== "computed" && <Badge>{t(`progression.source.${r.source}`)}</Badge>}
                        <span className="text-xs text-ink-muted">{t("progression.results.by", { name: r.finalized_by_name ?? "—", when: fmtDateTime(r.finalized_at, locale, tz) })}</span>
                      </div>
                      {r.note && <p className="mt-0.5 whitespace-pre-line break-words text-xs text-ink-muted">{r.note}</p>}
                      {r.status === "final" && (
                        <details className="mt-1">
                          <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-brand-700 hover:underline">{t("progression.results.withdraw")}</summary>
                          <ActionForm action={withdrawResultAction} className="mt-2 max-w-md space-y-2" confirm={t("progression.results.withdrawConfirm")}>
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="resultId" value={r.id} />
                            <TextField name="reason" label={t("progression.results.reason")} required maxLength={300} />
                            <SubmitButton variant="danger" size="sm">{t("progression.results.withdrawSubmit")}</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {preview.lines.length > 0 && (
        <Card>
          <CardHeader title={t("progression.manual.title")} description={t("progression.manual.intro")} />
          <ActionForm action={manualResultAction} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5" resetOnSuccess successMessage={t("progression.manual.done")}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="sectionId" value={s.id} />
            <SelectField name="personId" label={t("progression.col.learner")} required placeholder="" options={preview.lines.map((l) => ({ value: l.personId, label: `${l.displayName} (${l.studentNumber})` }))} />
            <SelectField
              name="source"
              label={t("progression.manual.source")}
              required
              options={[
                { value: "manual", label: t("progression.source.manual") },
                { value: "transfer", label: t("progression.source.transfer") },
              ]}
            />
            <TextField name="title" label={t("progression.manual.titleField")} required defaultValue={s.course_name ? `${s.course_code ? `${s.course_code} ` : ""}${s.course_name}` : s.name} maxLength={160} />
            <TextField name="percent" label={t("progression.col.percent")} type="number" inputMode="decimal" min={0} max={100} step="0.01" hint={t("progression.manual.percentHint")} />
            <TextField name="bandLabel" label={t("progression.col.band")} maxLength={40} />
            <TextField name="gradePoints" label={t("progression.col.points")} type="number" inputMode="decimal" min={0} step="0.01" />
            <TextField name="creditsAttempted" label={t("progression.col.attempted")} type="number" inputMode="decimal" min={0} step="0.5" />
            <TextField name="creditsEarned" label={t("progression.col.earned")} type="number" inputMode="decimal" min={0} step="0.5" />
            <SelectField
              name="passed"
              label={t("progression.col.result")}
              options={[
                { value: "", label: t("progression.manual.passAuto") },
                { value: "yes", label: t("progression.pass.yes") },
                { value: "no", label: t("progression.pass.no") },
              ]}
            />
            <TextareaField name="note" label={t("progression.manual.note")} required maxLength={500} hint={t("progression.manual.noteHint")} className="sm:col-span-2" />
            <div className="sm:col-span-2">
              <SubmitButton variant="secondary">{t("progression.manual.submit")}</SubmitButton>
            </div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
