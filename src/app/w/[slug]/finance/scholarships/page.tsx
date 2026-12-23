import { Archive, Award } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AWARD_LIST_LIMIT, canManageDefinitions, listAwards, listScholarships } from "@/server/services/fees";
import { intlLocale } from "@/lib/i18n";
import { formatPercentBp, minorToDecimal } from "@/lib/money";
import { Denied, scholarshipValueText } from "../invoices/ui";
import { archiveScholarshipAction } from "./actions";
import { AwardList } from "./award-list";
import { AwardForm, ScholarshipForm } from "./client";

export async function generateMetadata() {
  return { title: (await getT())("fees.scholarship.title") };
}

export default async function ScholarshipsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.scholarship.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const [scholarships, awards] = await Promise.all([listScholarships(ctx), listAwards(ctx)]);
  const canManage = can(ctx, "fees.manage");
  const canDefine = canManageDefinitions(ctx);
  const current = scholarships.filter((s) => !s.archived_at);
  const currency = ctx.institution.currency;

  return (
    <>
      <PageHeader title={t("fees.scholarship.title")} description={t("fees.scholarship.intro")} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("fees.scholarship.list")} />
          {scholarships.length === 0 ? (
            <EmptyState icon={Award} title={t("fees.scholarship.empty")} body={t("fees.scholarship.emptyBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {scholarships.map((s) => (
                <li key={s.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 basis-44">
                      <p className="break-words font-medium text-ink">{s.name}</p>
                      <p className="text-sm text-ink-muted">{t("fees.scholarship.openAwards", { count: s.open_awards })}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="font-semibold tabular-nums text-ink">{scholarshipValueText(s)}</span>
                      {s.archived_at && (
                        <Badge tone="neutral" icon={Archive}>
                          {t("fees.planStatus.archived")}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {canDefine && !s.archived_at && (
                    <details>
                      <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-brand-800">{t("common.edit")}</summary>
                      <div className="mt-1 space-y-4 rounded-lg border border-line p-3">
                        <ScholarshipForm
                          slug={slug}
                          scholarshipId={s.id}
                          initial={{
                            name: s.name,
                            kind: s.kind,
                            percent: s.percent_bp ? formatPercentBp(s.percent_bp).replace("%", "") : "",
                            amount: s.amount_minor && s.currency ? minorToDecimal(s.amount_minor, s.currency) : "",
                            currency: s.currency ?? currency,
                          }}
                        />
                        <ActionButton action={archiveScholarshipAction} hidden={{ slug, scholarshipId: s.id }} size="md" confirm={t("fees.scholarship.archiveConfirm")}>
                          <Archive aria-hidden className="h-4 w-4" />
                          {t("fees.plan.archive")}
                        </ActionButton>
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-4">
          {canManage && current.length > 0 && (
            <Card>
              <CardHeader title={t("fees.scholarship.awardTitle")} description={t("fees.scholarship.awardIntro")} />
              <div className="p-4 sm:p-5">
                <AwardForm slug={slug} today={ctx.today} scholarships={current.map((s) => ({ value: s.id, label: `${s.name} (${scholarshipValueText(s)})` }))} />
              </div>
            </Card>
          )}
          {canDefine && (
            <Card>
              <CardHeader title={t("fees.scholarship.new")} />
              <div className="p-4 sm:p-5">
                <ScholarshipForm slug={slug} initial={{ name: "", kind: "percent", percent: "", amount: "", currency }} />
              </div>
            </Card>
          )}
        </div>
      </div>
      <Card className="mt-4">
        <CardHeader title={t("fees.scholarship.awards")} description={awards.length >= AWARD_LIST_LIMIT ? t("fees.scholarship.awardsLimited", { count: AWARD_LIST_LIMIT }) : undefined} />
        {awards.length === 0 ? <EmptyState icon={Award} title={t("fees.scholarship.noAwards")} /> : <AwardList awards={awards} slug={slug} today={ctx.today} canManage={canManage} showLearner t={t} locale={locale} />}
      </Card>
    </>
  );
}
