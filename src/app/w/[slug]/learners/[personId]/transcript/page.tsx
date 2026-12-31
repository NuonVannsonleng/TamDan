// Guardian view of a linked learner's unofficial transcript and published report cards. Only
// guardians whose verified link allows results see anything; everyone else gets 404.
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getTranscript, publishedReportCards } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { TranscriptDocument, fmtDateTime } from "../../../progression/parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.transcript.title") };
}

export default async function GuardianTranscriptPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression")) notFound();
  if (!ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewResults)) notFound();
  let data: [Awaited<ReturnType<typeof getTranscript>>, Awaited<ReturnType<typeof publishedReportCards>>];
  try {
    data = await Promise.all([getTranscript(ctx, personId), publishedReportCards(ctx, personId)]);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const [tr, cards] = data;
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={`/w/${slug}/learners?learner=${personId}`} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {t("progression.my.backLearners")}
        </Link>
        <PrintButton />
      </div>
      <TranscriptDocument tr={tr} t={t} locale={locale} />
      <div className="no-print mt-5 print:hidden">
        <Card>
          <CardHeader title={t("progression.my.cards")} description={t("progression.my.cardsIntroGuardian")} />
          {cards.length === 0 ? (
            <EmptyState icon={FileText} title={t("progression.my.noCards")} />
          ) : (
            <ul className="divide-y divide-line">
              {cards.map((c) => (
                <li key={c.id}>
                  <Link href={`/w/${slug}/my-results/report-cards/${c.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                    <span className="font-medium">{c.period_name}</span>
                    <span className="text-sm text-ink-muted">{t("progression.my.publishedOn", { date: fmtDateTime(c.published_at, locale, ctx.institution.timezone) })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
