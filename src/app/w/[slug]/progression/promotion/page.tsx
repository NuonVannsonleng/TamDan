// Promotion runs: drafts waiting for decisions, applied runs kept as history.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightLeft, Plus } from "lucide-react";
import { Alert, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listPromotionRuns } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { RunStatusBadge, fmtDate } from "../parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.promotion.title") };
}

export default async function PromotionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression")) {
    return (
      <>
        <PageHeader title={t("progression.promotion.title")} />
        <Alert tone="info">{t("progression.moduleOff")}</Alert>
      </>
    );
  }
  if (!can(ctx, "progression.manage")) notFound();
  const base = `/w/${slug}/progression`;
  const runs = await listPromotionRuns(ctx);
  return (
    <>
      <PageHeader
        title={t("progression.promotion.title")}
        description={t("progression.promotion.intro")}
        back={{ href: base, label: t("progression.title") }}
        actions={
          <LinkButton href={`${base}/promotion/new`}>
            <Plus aria-hidden className="h-4 w-4" />
            {t("progression.promotion.new")}
          </LinkButton>
        }
      />
      <Card>
        {runs.length === 0 ? (
          <EmptyState icon={ArrowRightLeft} title={t("progression.promotion.empty")} body={t("progression.promotion.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {runs.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/promotion/${r.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium">
                      {r.from_section_name}
                      {r.to_period_name ? ` → ${r.to_period_name}` : ""}
                    </span>
                    <span className="block text-sm text-ink-muted">
                      {[r.campus_name, t("progression.promotion.effectiveOn", { date: fmtDate(r.effective_date, locale) }), t("progression.promotion.learners", { n: r.learners })].join(" · ")}
                    </span>
                  </span>
                  <RunStatusBadge status={r.status} t={t} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
