// Guardian view of a learner's published results. Only for a verified link that allows results
// (adult learners' consent is applied in the access context); everyone else gets a 404.
import { notFound } from "next/navigation";
import { EyeOff } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { learnerResults } from "@/server/services/gradebook";
import { myLearners } from "@/server/services/students";
import { LearnerSwitch } from "../../../learner-switch";
import { learnerAssignmentStatus } from "@/server/services/submissions";
import { PublishedResults } from "../../../gradebook/published-results";
import { SubmissionBadge } from "../../../assignments/ui";
import { sectionTitle } from "../../../gradebook/ui";
import { fmtDateTime, isUuid } from "../../../attendance/format";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.guardian.title") };
}

export default async function LearnerResultsPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  if (!isUuid(personId)) notFound();
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "gradebook")) notFound();
  const link = ctx.guardianOf.find((g) => g.studentPersonId === personId);
  const self = ctx.isStudent && ctx.personId === personId;
  if (!link && !self) notFound();
  const t = await getT();
  const locale = await getLocale();
  const shared = (await myLearners(ctx)).filter((l) => ctx.guardianOf.some((g) => g.studentPersonId === l.person_id && g.canViewResults));
  const back = { href: `/w/${slug}/learners?learner=${personId}`, label: t("gradebook.guardian.back") };

  if (link && !link.canViewResults && !self) {
    return (
      <>
        <PageHeader back={back} title={t("gradebook.guardian.title")} />
        <Card>
          <EmptyState icon={EyeOff} title={t("gradebook.guardian.notShared")} body={t("gradebook.guardian.notSharedBody")} />
        </Card>
      </>
    );
  }
  let data: Awaited<ReturnType<typeof learnerResults>>;
  try {
    data = await learnerResults(ctx, personId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  // Assignment status (submitted, late, missing, open) for guardians; never submission content.
  const assignments =
    link && link.canViewResults && moduleEnabled(ctx, "assignments")
      ? await learnerAssignmentStatus(ctx, personId).catch((e) => {
          if (e instanceof AppError) return null;
          throw e;
        })
      : null;
  return (
    <>
      <PageHeader back={back} title={t("gradebook.guardian.titleFor", { name: data.learner.display_name })} description={t("gradebook.guardian.intro")} />
      <LearnerSwitch label={t("people.learners.switcher")} learners={shared} selected={personId} href={(id) => `/w/${slug}/learners/${id}/results`} />
      <PublishedResults sections={data.sections} t={t} locale={locale} />
      {assignments && assignments.length > 0 && (
        <Card className="mt-5">
          <CardHeader title={t("assignments.guardianTitle")} description={t("assignments.guardianHint")} />
          <ul className="divide-y divide-line">
            {assignments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                <span className="min-w-0">
                  <span className="block font-medium break-words">{a.title}</span>
                  <span className="block text-xs text-ink-muted">
                    {sectionTitle({ name: a.section_name, course_name: a.course_name })} ·{" "}
                    {a.due_at ? t("assignments.due", { time: fmtDateTime(locale, a.due_at, ctx.institution.timezone) }) : t("assignments.noDue")}
                  </span>
                </span>
                <SubmissionBadge status={a.status} t={t} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
