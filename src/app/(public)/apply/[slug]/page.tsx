import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Card, LinkButton } from "@/components/ui";
import { InstitutionLine, schoolView } from "@/components/institution";
import { verifiedKindKey } from "@/lib/verified";
import { getLocale, getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { listOpenCycles } from "@/server/services/admissions";
import { intlLocale } from "@/lib/i18n";
import { fmtDate } from "@/app/w/[slug]/admissions/ui";

export const metadata = { title: "Apply" };

/**
 * Public list of an institution's open admission cycles. Shows only what the institution chose to
 * publish. Unknown institution, admissions turned off, or nothing open: the same 404.
 */
export default async function ApplyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const pub = await listOpenCycles(slug);
  if (!pub) notFound();
  const school = schoolView(pub.institution, await getLocale());
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const user = await getCurrentUser();
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl">
        <div className="mb-5">
          <InstitutionLine school={school}>{school.verifiedOn && t(verifiedKindKey(school.type))}</InstitutionLine>
        </div>
        <h1 className="mb-2 text-2xl font-semibold text-heading">{t("admissions.public.title", { institution: pub.institution.name })}</h1>
        <p className="mb-6 text-ink-muted">{t("admissions.public.intro")}</p>
        <ul className="space-y-4">
          {pub.cycles.map((c) => (
            <li key={c.id}>
              <Card className="space-y-3 p-4 sm:p-5">
                <div>
                  <h2 className="text-lg font-semibold text-ink">{c.name}</h2>
                  <p className="text-sm text-ink-muted">{[c.program_name, c.campus_name].filter(Boolean).join(" · ")}</p>
                </div>
                <p className="flex items-center gap-2 text-sm text-ink">
                  <CalendarRange aria-hidden className="h-4 w-4 text-ink-muted" />
                  {t("admissions.public.closes", { date: fmtDate(c.closes_on, locale) })}
                </p>
                {c.instructions && <p className="whitespace-pre-line break-words text-sm text-ink">{c.instructions}</p>}
                <LinkButton href={`/apply/${pub.institution.slug}/${c.id}`} className="w-full sm:w-auto">
                  {t("admissions.public.apply")}
                </LinkButton>
              </Card>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-ink-muted">
          {user ? (
            <Link href="/applications" className="text-brand-700 underline">
              {t("admissions.public.myApplications")}
            </Link>
          ) : (
            t("admissions.public.accountNote")
          )}
        </p>
      </div>
    </PublicShell>
  );
}
