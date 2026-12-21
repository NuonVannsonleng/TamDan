// Gradebook home: the caller's own classes and, for staff, every section in scope.
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpenCheck, ClipboardCheck, Scale } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { gradebookSections, type GradebookSectionRow } from "@/server/services/gradebook";
import { sectionTitle } from "./ui";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.title") };
}

export default async function GradebookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "gradebook")) notFound();
  const t = await getT();
  let rows: GradebookSectionRow[];
  try {
    rows = await gradebookSections(ctx);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const base = `/w/${slug}/gradebook`;
  const mine = rows.filter((r) => r.mine);
  const others = rows.filter((r) => !r.mine);

  return (
    <>
      <PageHeader
        title={t("gradebook.title")}
        description={t("gradebook.intro")}
        actions={
          <>
            {can(ctx, "grades.review") && (
              <LinkButton href={`${base}/review`} variant="secondary">
                <ClipboardCheck aria-hidden className="h-4 w-4" />
                {t("gradebook.review.title")}
              </LinkButton>
            )}
            {can(ctx, "grading.manage") && (
              <LinkButton href={`${base}/schemes`} variant="secondary">
                <Scale aria-hidden className="h-4 w-4" />
                {t("gradebook.schemes.title")}
              </LinkButton>
            )}
          </>
        }
      />
      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={BookOpenCheck} title={t("gradebook.sections.empty")} body={t("gradebook.sections.emptyBody")} />
        </Card>
      ) : (
        <div className="space-y-5">
          {mine.length > 0 && <SectionList title={t("gradebook.sections.mine")} rows={mine} base={base} t={t} />}
          {others.length > 0 && <SectionList title={mine.length ? t("gradebook.sections.others") : t("gradebook.sections.all")} rows={others} base={base} t={t} />}
        </div>
      )}
    </>
  );
}

function SectionList({ title, rows, base, t }: { title: string; rows: GradebookSectionRow[]; base: string; t: Awaited<ReturnType<typeof getT>> }) {
  return (
    <Card>
      <CardHeader title={title} />
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`${base}/${r.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
              <span className="min-w-0">
                <span className="block font-medium break-words text-ink">{sectionTitle(r)}</span>
                <span className="block text-xs text-ink-muted">
                  {r.campus_name} · {t("gradebook.sections.learners", { count: r.enrolled })} · {t("gradebook.sections.assessments", { count: r.assessments })}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {r.in_review > 0 && <Badge tone="navy">{t("gradebook.sections.inReview", { count: r.in_review })}</Badge>}
                {r.open > 0 && <Badge tone="neutral">{t("gradebook.sections.open", { count: r.open })}</Badge>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
