// One report card (staff view): publish, withdraw with a reason, regenerate a draft, print.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Card, CardHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextField, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getReportCard } from "@/server/services/progression";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { generateCardAction, publishCardAction, withdrawCardAction } from "../../actions";
import { CardStatusBadge, ReportCardDocument, fmtDateTime } from "../../parts";
import { NewDraftForm } from "../../client";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.card.title") };
}

export default async function ReportCardPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "progression") || !can(ctx, "progression.manage")) notFound();
  let card: Awaited<ReturnType<typeof getReportCard>>;
  try {
    card = await getReportCard(ctx, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  if (card.access !== "staff") notFound();
  const base = `/w/${slug}/progression`;
  const tz = ctx.institution.timezone;

  return (
    <>
      <div className="no-print print:hidden">
        <Link href={`${base}/report-cards?period=${card.period_id}`} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {t("progression.cards.title")}
        </Link>
        <Card className="mb-5">
          <CardHeader
            title={
              <span className="flex flex-wrap items-center gap-2">
                {card.display_name} · {card.period_name} <CardStatusBadge status={card.status} t={t} />
              </span>
            }
            description={[
              t("progression.cards.generatedBy", { name: card.generated_by_name ?? "—", when: fmtDateTime(card.generated_at, locale, tz) }),
              card.published_at ? t("progression.cards.publishedBy", { name: card.published_by_name ?? "—", when: fmtDateTime(card.published_at, locale, tz) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            actions={<PrintButton />}
          />
          <div className="space-y-4 p-4 sm:p-5">
            {card.status === "withdrawn" && <Alert tone="warning" title={t("progression.cards.withdrawnTitle")}>{card.withdrawn_reason}</Alert>}
            {card.status === "draft" && (
              <>
                <Alert tone="info">{t("progression.cards.draftInfo")}</Alert>
                <div className="flex flex-wrap items-start gap-3">
                  <ActionForm action={publishCardAction} confirm={t("progression.cards.publishConfirm")} successMessage={t("progression.cards.publishDone")}>
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="id" value={card.id} />
                    <input type="hidden" name="version" value={card.version} />
                    <SubmitButton>{t("progression.cards.publish")}</SubmitButton>
                  </ActionForm>
                </div>
                <details>
                  <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-brand-700 hover:underline">{t("progression.cards.regenerate")}</summary>
                  <ActionForm action={generateCardAction} className="mt-2 max-w-xl space-y-3" successMessage={t("progression.cards.regenerated")}>
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="personId" value={card.person_id} />
                    <input type="hidden" name="periodId" value={card.period_id} />
                    <TextareaField name="comment" label={t("progression.card.comment")} defaultValue={card.comment ?? ""} maxLength={1000} hint={t("progression.cards.regenerateHint")} />
                    <SubmitButton variant="secondary">{t("progression.cards.regenerateSubmit")}</SubmitButton>
                  </ActionForm>
                </details>
              </>
            )}
            {card.status === "published" && <Alert tone="success">{t("progression.cards.publishedInfo")}</Alert>}
            {card.status !== "withdrawn" && (
              <details>
                <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-danger hover:underline">{t("progression.cards.withdraw")}</summary>
                <ActionForm action={withdrawCardAction} className="mt-2 max-w-md space-y-3" confirm={t("progression.cards.withdrawConfirm")} successMessage={t("progression.cards.withdrawDone")}>
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="id" value={card.id} />
                  <TextField name="reason" label={t("progression.results.reason")} required maxLength={300} />
                  <SubmitButton variant="danger" size="sm">{t("progression.cards.withdrawSubmit")}</SubmitButton>
                </ActionForm>
              </details>
            )}
            {card.status === "withdrawn" && <NewDraftForm slug={slug} personId={card.person_id} periodId={card.period_id} label={t("progression.cards.newDraft")} />}
            <Link href={`${base}/transcripts/${card.person_id}`} className="inline-flex min-h-10 items-center text-sm text-brand-700 hover:underline">
              {t("progression.transcript.open")}
            </Link>
          </div>
        </Card>
      </div>
      <ReportCardDocument snap={card.snapshot} status={card.status} t={t} locale={locale} />
    </>
  );
}
