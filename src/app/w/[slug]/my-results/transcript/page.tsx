// The learner's own unofficial transcript and published report cards.
import Link from "next/link";
import { FileText, Lock } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { getTranscript, publishedReportCards } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../reports/print-button";
import { TranscriptDocument, fmtDateTime } from "../../progression/parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.transcript.title") };
}

export default async function MyTranscriptPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression"))
    return (
      <>
        <PageHeader title={t("progression.transcript.title")} />
        <Alert tone="info">{t("progression.moduleOff")}</Alert>
      </>
    );
  if (!ctx.isStudent)
    return (
      <>
        <PageHeader title={t("progression.transcript.title")} />
        <Card>
          <EmptyState icon={Lock} title={t("progression.my.notStudent")} body={t("progression.my.notStudentBody")} actions={<LinkButton href={`/w/${slug}`}>{t("nav.home")}</LinkButton>} />
        </Card>
      </>
    );
  const [tr, cards] = await Promise.all([getTranscript(ctx, ctx.personId), publishedReportCards(ctx, ctx.personId)]);
  return (
    <>
      <div className="no-print mb-4 flex justify-end print:hidden">
        <PrintButton />
      </div>
      <TranscriptDocument tr={tr} t={t} locale={locale} />
      <div className="no-print mt-5 print:hidden">
        <Card>
          <CardHeader title={t("progression.my.cards")} description={t("progression.my.cardsIntro")} />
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
