// A learner's transcript (staff with progression.manage or grades.view in campus scope), with the
// learner's report cards and a form to draft a new one.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardHeader } from "@/components/ui";
import { ActionForm, SelectField, SubmitButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listPeriods } from "@/server/services/academics";
import { getTranscript, listReportCards } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { generateCardAction } from "../../actions";
import { CardStatusBadge, TranscriptDocument } from "../../parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.transcript.title") };
}

export default async function StaffTranscriptPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression")) notFound();
  let tr: Awaited<ReturnType<typeof getTranscript>>;
  try {
    tr = await getTranscript(ctx, personId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  if (tr.access !== "staff") notFound();
  const manage = can(ctx, "progression.manage");
  const [cards, periods] = manage ? await Promise.all([listReportCards(ctx, { personId }), listPeriods(ctx)]) : [[], []];
  const base = `/w/${slug}/progression`;

  return (
    <>
      <div className="no-print print:hidden">
        <Link href={`${base}/transcripts`} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {t("progression.transcript.lookup")}
        </Link>
        <div className="mb-4 flex flex-wrap gap-2">
          <PrintButton />
        </div>
        {manage && (
          <Card className="mb-5">
            <CardHeader title={t("progression.cards.forLearner")} />
            {cards.length > 0 && (
              <ul className="divide-y divide-line border-b border-line">
                {cards.map((c) => (
                  <li key={c.id}>
                    <Link href={`${base}/report-cards/${c.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                      <span className="font-medium">{c.period_name}</span>
                      <CardStatusBadge status={c.status} t={t} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {periods.length > 0 && (
              <ActionForm action={generateCardAction} className="flex flex-wrap items-end gap-3 p-4 sm:p-5" successMessage={t("progression.cards.generatedDone")}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="personId" value={personId} />
                <SelectField name="periodId" label={t("progression.filters.period")} required options={periods.map((p) => ({ value: p.id, label: p.parent_id ? `— ${p.name}` : p.name }))} className="min-w-48" />
                <SubmitButton variant="secondary">{t("progression.cards.generate")}</SubmitButton>
              </ActionForm>
            )}
          </Card>
        )}
      </div>
      <TranscriptDocument tr={tr} t={t} locale={locale} />
    </>
  );
}
