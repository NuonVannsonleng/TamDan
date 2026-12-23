// A published report card as the learner or a guardian (with results visibility) sees it.
// Drafts, withdrawn cards and other learners' cards answer 404.
import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getReportCard } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { ReportCardDocument } from "../../../progression/parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.card.title") };
}

export default async function MyReportCardPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression")) notFound();
  let card: Awaited<ReturnType<typeof getReportCard>>;
  try {
    card = await getReportCard(ctx, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  // This page is for learners and guardians; staff use the progression area.
  if (card.status !== "published") notFound();
  const back =
    card.access === "self"
      ? { href: `/w/${slug}/my-results/transcript`, label: t("progression.my.backTranscript") }
      : card.access === "guardian"
        ? { href: `/w/${slug}/learners/${card.person_id}/transcript`, label: t("progression.my.backTranscript") }
        : { href: `/w/${slug}/progression/report-cards/${card.id}`, label: t("progression.cards.title") };
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={back.href} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {back.label}
        </Link>
        <PrintButton />
      </div>
      <ReportCardDocument snap={card.snapshot} status={card.status} t={t} locale={locale} />
    </>
  );
}
