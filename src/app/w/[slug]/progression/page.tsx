// Progression home: sections with their finalize status, report cards by period, promotion and
// transcript lookup. Registrars, directors and owners (progression.manage) within campus scope.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightLeft, BookOpenCheck, FileText, Search } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listPeriods } from "@/server/services/academics";
import { listProgressionSections, reportCardPeriods } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { fmtDateTime } from "./parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.title") };
}

export default async function ProgressionPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ period?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/progression`;
  if (!moduleEnabled(ctx, "progression"))
    return (
      <>
        <PageHeader title={t("progression.title")} />
        <Alert tone="info">{t("progression.moduleOff")}</Alert>
      </>
    );
  if (!can(ctx, "progression.manage")) notFound();

  const periods = await listPeriods(ctx);
  const periodId = periods.some((p) => p.id === sp.period) ? sp.period : undefined;
  const [sections, cardPeriods] = await Promise.all([listProgressionSections(ctx, { periodId }), reportCardPeriods(ctx)]);
  const withCards = cardPeriods.filter((p) => p.drafts + p.published + p.withdrawn > 0);

  return (
    <>
      <PageHeader
        title={t("progression.title")}
        description={t("progression.intro")}
        actions={
          <>
            <LinkButton href={`${base}/promotion`} variant="secondary">
              <ArrowRightLeft aria-hidden className="h-4 w-4" />
              {t("progression.promotion.title")}
            </LinkButton>
            <LinkButton href={`${base}/report-cards`} variant="secondary">
              <FileText aria-hidden className="h-4 w-4" />
              {t("progression.cards.title")}
            </LinkButton>
          </>
        }
      />

      <Card className="mb-5">
        <CardHeader title={t("progression.sections.title")} description={t("progression.sections.intro")} />
        <form method="get" className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor="pg-period" className="mb-1 block text-sm font-medium">
              {t("progression.filters.period")}
            </label>
            <select id="pg-period" name="period" defaultValue={periodId ?? ""} className={inputClass}>
              <option value="">{t("progression.filters.allPeriods")}</option>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.parent_id ? `— ${p.name}` : p.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("progression.filters.apply")}
          </button>
        </form>
        {sections.length === 0 ? (
          <EmptyState icon={BookOpenCheck} title={t("progression.sections.empty")} body={t("progression.sections.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {sections.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <Link href={`${base}/sections/${s.id}`} className="break-words font-medium text-brand-800 hover:underline">
                    {s.course_name ? `${s.course_code ? `${s.course_code} · ` : ""}${s.course_name} — ${s.name}` : s.name}
                  </Link>
                  <p className="text-sm text-ink-muted">
                    {[s.period_name, s.campus_name, t("progression.sections.enrolled", { n: s.enrolled })].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={s.published ? "brand" : "neutral"}>{t("progression.sections.published", { n: s.published })}</Badge>
                  {s.unpublished > 0 && <Badge tone="warn">{t("progression.sections.unpublished", { n: s.unpublished })}</Badge>}
                  {s.finals > 0 ? (
                    <Badge tone="ok">{t("progression.sections.finalized", { n: s.finals, when: fmtDateTime(s.last_finalized_at, locale, ctx.institution.timezone) })}</Badge>
                  ) : (
                    <Badge>{t("progression.sections.notFinalized")}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("progression.cards.byPeriod")} description={t("progression.cards.byPeriodIntro")} />
          {withCards.length === 0 ? (
            <EmptyState icon={FileText} title={t("progression.cards.none")} body={t("progression.cards.noneBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {withCards.map((p) => (
                <li key={p.period_id}>
                  <Link href={`${base}/report-cards?period=${p.period_id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                    <span className="font-medium">{p.period_name}</span>
                    <span className="flex flex-wrap gap-2">
                      {p.drafts > 0 && <Badge tone="warn">{t("progression.cards.drafts", { n: p.drafts })}</Badge>}
                      <Badge tone="ok">{t("progression.cards.publishedN", { n: p.published })}</Badge>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title={t("progression.transcript.lookup")} description={t("progression.transcript.lookupIntro")} />
          <form method="get" action={`${base}/transcripts`} className="flex flex-wrap items-end gap-3 p-4 sm:p-5">
            <div className="min-w-0 flex-1">
              <label htmlFor="pg-q" className="mb-1 block text-sm font-medium">
                {t("progression.transcript.search")}
              </label>
              <input id="pg-q" name="q" type="search" className={inputClass} />
            </div>
            <button type="submit" className={buttonClass("primary")}>
              <Search aria-hidden className="h-4 w-4" />
              {t("progression.transcript.find")}
            </button>
          </form>
        </Card>
      </div>
    </>
  );
}
