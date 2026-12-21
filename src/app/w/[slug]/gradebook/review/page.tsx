// Review queue: results waiting for a decision and approved results waiting to be published,
// within the reviewer's campus scope.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { reviewQueue, type ReviewItem } from "@/server/services/gradebook";
import { fmtDateTime } from "../../attendance/format";
import { StatusBadge, sectionTitle } from "../ui";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.review.title") };
}

export default async function ReviewQueuePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  let q: { inReview: ReviewItem[]; approved: ReviewItem[] };
  try {
    q = await reviewQueue(ctx);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const base = `/w/${slug}/gradebook`;
  const tz = ctx.institution.timezone;

  const list = (items: ReviewItem[], empty: string) =>
    items.length === 0 ? (
      <EmptyState icon={ClipboardCheck} title={empty} />
    ) : (
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <li key={i.id}>
            <Link href={`${base}/assessment/${i.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
              <span className="min-w-0">
                <span className="block font-medium break-words text-ink">{i.title}</span>
                <span className="block text-xs text-ink-muted">
                  {sectionTitle({ name: i.section_name, course_name: i.course_name })} · {i.campus_name} · {t("gradebook.review.results", { count: i.results })}
                </span>
                <span className="block text-xs text-ink-muted">
                  {t("gradebook.workflow.submittedBy", { name: i.submitted_by_name ?? "", time: i.submitted_at ? fmtDateTime(locale, i.submitted_at, tz) : "" })}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {i.own && i.results_status === "in_review" && <Badge tone="warn">{t("gradebook.review.ownBadge")}</Badge>}
                <StatusBadge status={i.results_status} t={t} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );

  return (
    <>
      <PageHeader back={{ href: base, label: t("gradebook.title") }} title={t("gradebook.review.title")} description={t("gradebook.review.intro")} />
      <div className="space-y-5">
        <Card>
          <CardHeader title={t("gradebook.review.waiting", { count: q.inReview.length })} />
          {list(q.inReview, t("gradebook.review.emptyWaiting"))}
        </Card>
        <Card>
          <CardHeader title={t("gradebook.review.toPublish", { count: q.approved.length })} description={t("gradebook.workflow.notYetVisible")} />
          {list(q.approved, t("gradebook.review.emptyPublish"))}
        </Card>
      </div>
    </>
  );
}
