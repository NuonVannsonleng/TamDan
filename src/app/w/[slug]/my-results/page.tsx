// A learner's own published results, grouped by section with the weighted percentage and band.
// Unpublished results never reach this page.
import { notFound } from "next/navigation";
import { LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { myResults, type PublishedSectionResults } from "@/server/services/gradebook";
import { PublishedResults } from "../gradebook/published-results";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.my.title") };
}

export default async function MyResultsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!ctx.isStudent || !moduleEnabled(ctx, "gradebook")) notFound();
  const t = await getT();
  const locale = await getLocale();
  let sections: PublishedSectionResults[];
  try {
    sections = await myResults(ctx);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  return (
    <>
      <PageHeader
        title={t("gradebook.my.title")}
        description={t("gradebook.my.intro")}
        actions={moduleEnabled(ctx, "progression") ? <LinkButton href={`/w/${slug}/my-results/transcript`} variant="secondary">{t("progression.myLink")}</LinkButton> : undefined}
      />
      <PublishedResults sections={sections} t={t} locale={locale} />
    </>
  );
}
