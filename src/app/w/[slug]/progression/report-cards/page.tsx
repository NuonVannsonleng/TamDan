// Report cards in campus scope, filtered by period and status, with "publish all drafts".
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { ActionForm, SubmitButton, inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listPeriods } from "@/server/services/academics";
import { listReportCards } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { publishDraftsAction } from "../actions";
import { CardStatusBadge, credits, fmtDateTime, n2 } from "../parts";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.cards.title") };
}

export default async function ReportCardsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ period?: string; status?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression") || !can(ctx, "progression.manage")) notFound();
  const base = `/w/${slug}/progression`;
  const periods = await listPeriods(ctx);
  const periodId = periods.some((p) => p.id === sp.period) ? sp.period : undefined;
  const status = ["draft", "published", "withdrawn"].includes(sp.status ?? "") ? sp.status : undefined;
  const cards = await listReportCards(ctx, { periodId, status });
  const drafts = cards.filter((c) => c.status === "draft").length;

  return (
    <>
      <PageHeader title={t("progression.cards.title")} description={t("progression.cards.intro")} back={{ href: base, label: t("progression.title") }} />
      <Card className="mb-5">
        <form method="get" className="flex flex-wrap items-end gap-3 p-4 sm:p-5">
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor="rc-period" className="mb-1 block text-sm font-medium">
              {t("progression.filters.period")}
            </label>
            <select id="rc-period" name="period" defaultValue={periodId ?? ""} className={inputClass}>
              <option value="">{t("progression.filters.allPeriods")}</option>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.parent_id ? `— ${p.name}` : p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor="rc-status" className="mb-1 block text-sm font-medium">
              {t("progression.filters.status")}
            </label>
            <select id="rc-status" name="status" defaultValue={status ?? ""} className={inputClass}>
              <option value="">{t("progression.filters.allStatuses")}</option>
              {(["draft", "published", "withdrawn"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`progression.cardStatus.${s}`)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("progression.filters.apply")}
          </button>
        </form>
      </Card>

      {periodId && drafts > 0 && (
        <Card className="mb-5">
          <ActionForm action={publishDraftsAction} className="flex flex-wrap items-center gap-3 p-4 sm:p-5" confirm={t("progression.cards.publishAllConfirm", { n: drafts })} successMessage={t("progression.cards.publishAllDone")}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="periodId" value={periodId} />
            <p className="flex-1 text-sm">{t("progression.cards.publishAllIntro", { n: drafts })}</p>
            <SubmitButton>{t("progression.cards.publishAll")}</SubmitButton>
          </ActionForm>
        </Card>
      )}

      <Card>
        <CardHeader title={t("progression.cards.list", { n: cards.length })} />
        {cards.length === 0 ? (
          <EmptyState icon={FileText} title={t("progression.cards.none")} body={t("progression.cards.noneBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {cards.map((c) => (
              <li key={c.id}>
                <Link href={`${base}/report-cards/${c.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{c.display_name}</span>
                    <span className="block text-sm text-ink-muted">
                      {c.student_number} · {c.period_name} · {t("progression.cards.generated", { when: fmtDateTime(c.generated_at, locale, ctx.institution.timezone) })}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="tabular-nums">{t("progression.cards.gpaCredits", { gpa: n2(c.gpa), credits: credits(c.credits_earned) })}</span>
                    <CardStatusBadge status={c.status} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
