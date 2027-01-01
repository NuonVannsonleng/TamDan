import { MessageSquareHeart } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { FeedbackForm } from "@/components/feedback";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { myFeedback } from "@/server/services/feedback";
import { fmtDateTime } from "../attendance/format";

export async function generateMetadata() {
  return { title: (await getT())("feedback.title") };
}

const TONE = { open: "neutral", answered: "ok", closed: "neutral" } as const;

/** Everyone in the workspace: write to TamDan and read the answers. */
export default async function FeedbackPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const mine = await myFeedback(ctx);
  const when = (d: Date) => fmtDateTime(locale, d, ctx.institution.timezone);
  return (
    <>
      <PageHeader title={t("feedback.title")} description={t("feedback.intro")} />
      <div className="max-w-3xl space-y-5">
        <Card className="p-4 sm:p-5">
          <FeedbackForm slug={slug} page="/feedback" />
        </Card>
        <Card aria-labelledby="mine-title">
          <CardHeader id="mine-title" title={t("feedback.mine")} />
          {mine.length === 0 ? (
            <EmptyState icon={MessageSquareHeart} title={t("feedback.none")} />
          ) : (
            <ul className="divide-y divide-line">
              {mine.map((f) => (
                <li key={f.id} className="space-y-2 px-4 py-4 sm:px-5">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <span className="font-medium text-ink">{t(`feedback.kinds.${f.kind}`)}</span>
                    <time dateTime={new Date(f.created_at).toISOString()}>{when(f.created_at)}</time>
                    <Badge tone={TONE[f.status]}>{t(`feedback.status.${f.status}`)}</Badge>
                  </p>
                  <p className="whitespace-pre-wrap break-words">{f.message}</p>
                  {f.reply && (
                    <div className="rounded-2xl rounded-tl-md bg-brand-50 px-4 py-3">
                      <p className="text-sm font-semibold text-brand-800">{t("feedback.answerFrom", { date: when(f.decided_at!) })}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words">{f.reply}</p>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
