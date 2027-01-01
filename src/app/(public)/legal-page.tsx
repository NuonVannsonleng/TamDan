import Link from "next/link";
import { PublicShell } from "@/components/brand";
import { Alert } from "@/components/ui";
import { getLocale, getT } from "@/server/i18n";
import { intlLocale } from "@/lib/i18n";
import { emailIsLive } from "@/server/auth/email-service";
import { operatorContact, publicTerms } from "@/server/services/subscriptions";
import { LEGAL, LEGAL_REVIEWED_ON, LEGAL_UPDATED_ON } from "./legal-text";

/** The privacy page and the terms: the same quiet layout, made to be read on a phone and printed. */
export async function LegalPage({ kind }: { kind: "privacy" | "terms" }) {
  const [t, locale, days, contact] = await Promise.all([getT(), getLocale(), publicTerms(), operatorContact()]);
  const parts = LEGAL[kind][locale]({ ...days, hosted: !!process.env.VERCEL, email: emailIsLive() });
  const other = kind === "privacy" ? "terms" : "privacy";
  const date = (d: string) => new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  return (
    <PublicShell wide>
      <article className="mx-auto max-w-[68ch]">
        <h1 className="text-2xl font-semibold tracking-tight text-heading sm:text-3xl">{t(`privacy.legal.${kind}`)}</h1>
        <p className="mt-2 text-sm text-ink-muted">{t("privacy.legal.updated", { date: date(LEGAL_UPDATED_ON) })}</p>
        {!LEGAL_REVIEWED_ON && (
          <Alert tone="warning" title={t("privacy.legal.draft")} className="mt-5">
            {t("privacy.legal.draftBody")}
          </Alert>
        )}
        {parts.map((p) => (
          <section key={p.title} className="mt-8">
            <h2 className="text-lg font-semibold text-heading">{p.title}</h2>
            {p.text.map((x) => (
              <p key={x} className="mt-2 leading-relaxed">
                {x}
              </p>
            ))}
          </section>
        ))}
        <section className="mt-8">
          <h2 className="text-lg font-semibold text-heading">{t("privacy.legal.contact")}</h2>
          {contact.details ? (
            <address className="mt-2 whitespace-pre-line not-italic leading-relaxed">{`${contact.name}\n${contact.details}`}</address>
          ) : (
            <p className="mt-2">{t("privacy.legal.noContact")}</p>
          )}
        </section>
        <p className="mt-10 border-t border-line pt-4">
          <Link href={`/${other}`} className="inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline">
            {t(`privacy.legal.${other}`)}
          </Link>
        </p>
      </article>
    </PublicShell>
  );
}
