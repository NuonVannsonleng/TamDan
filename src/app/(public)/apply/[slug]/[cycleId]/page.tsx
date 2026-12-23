import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PublicShell } from "@/components/brand";
import { Alert, Card, LinkButton } from "@/components/ui";
import { getLocale, getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { devToolsEnabled } from "@/server/auth/mail";
import { getMyApplicationForCycle, getOpenCycle, STATEMENT_MAX } from "@/server/services/admissions";
import { intlLocale } from "@/lib/i18n";
import { ApplicationStatusBadge, fmtDate } from "@/app/w/[slug]/admissions/ui";
import { DevInboxHint, ResendVerification } from "../../../forms";
import { ApplicationForm } from "../../forms";

export const metadata = { title: "Application form" };

export default async function ApplyFormPage({ params }: { params: Promise<{ slug: string; cycleId: string }> }) {
  const { slug, cycleId } = await params;
  const open = await getOpenCycle(slug, cycleId);
  if (!open) notFound();
  const here = `/apply/${open.institution.slug}/${open.cycle.id}`;
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(here)}`);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const { institution, cycle } = open;

  const header = (
    <>
      <Link href={`/apply/${institution.slug}`} className="mb-1 inline-block text-sm text-brand-700 hover:underline">
        ← {institution.name}
      </Link>
      <h1 className="mb-1 text-2xl font-semibold text-navy-900">{t("admissions.apply.title", { cycle: cycle.name })}</h1>
      <p className="mb-1 text-sm text-ink-muted">{[cycle.program_name, cycle.campus_name].filter(Boolean).join(" · ")}</p>
      <p className="mb-5 text-sm text-ink-muted">{t("admissions.public.closes", { date: fmtDate(cycle.closes_on, locale) })}</p>
      {cycle.instructions && (
        <Alert tone="info" className="mb-5" title={t("admissions.apply.instructions")}>
          <span className="whitespace-pre-line break-words">{cycle.instructions}</span>
        </Alert>
      )}
    </>
  );

  if (!user.email_verified_at) {
    return (
      <PublicShell wide>
        <div className="mx-auto max-w-2xl">
          {header}
          <Card className="space-y-4 p-5">
            <Alert tone="warning">{t("admissions.apply.verifyFirst", { email: user.email })}</Alert>
            <ResendVerification />
            {devToolsEnabled() && <DevInboxHint />}
          </Card>
        </div>
      </PublicShell>
    );
  }

  const mine = await getMyApplicationForCycle(user, institution.slug, cycle.id);
  if (mine && mine.status !== "draft") {
    return (
      <PublicShell wide>
        <div className="mx-auto max-w-2xl">
          {header}
          <Card className="space-y-4 p-5">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {t("admissions.apply.alreadyApplied")} <ApplicationStatusBadge status={mine.status} t={t} />
            </p>
            <LinkButton href="/applications">{t("admissions.public.myApplications")}</LinkButton>
          </Card>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl">
        {header}
        <p className="mb-4 text-sm text-ink-muted">{t("admissions.apply.signedInAs", { email: user.email })}</p>
        {mine && <Alert className="mb-4">{t("admissions.apply.continueDraft")}</Alert>}
        <Card className="p-4 sm:p-6">
          <ApplicationForm
            slug={institution.slug}
            cycleId={cycle.id}
            version={mine?.version ?? null}
            maxStatement={STATEMENT_MAX}
            initial={{
              givenName: mine?.given_name ?? "",
              familyName: mine?.family_name ?? "",
              localName: mine?.local_name ?? "",
              birthDate: mine?.birth_date ?? "",
              email: mine?.email ?? "",
              phone: mine?.phone ?? "",
              guardianName: mine?.guardian_name ?? "",
              guardianPhone: mine?.guardian_phone ?? "",
              previousSchool: mine?.previous_school ?? "",
              statement: mine?.statement ?? "",
            }}
          />
        </Card>
      </div>
    </PublicShell>
  );
}
