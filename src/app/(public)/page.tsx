// Welcome page: what TamDan is, with sign-in right there. Someone already signed in gets a way back
// to their workspaces instead of the form.
import { demoPeople, isDemoSite } from "@/server/demo-site";
import Link from "next/link";
import { ArrowDown } from "lucide-react";
import { Wordmark } from "@/components/brand";
import { LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { publicTerms } from "@/server/services/subscriptions";
import { AuthScene } from "./auth-scene";
import { PasteInviteForm, SignInForm } from "./forms";
import { WelcomeDemo } from "./welcome-demo";
import { WelcomeRoles } from "./welcome-roles";

export async function generateMetadata() {
  return { title: { absolute: (await getT())("welcome.metaTitle") } };
}

const h2 = "max-w-3xl text-balance text-3xl font-semibold leading-tight tracking-tight text-heading sm:text-4xl";

export default async function Welcome() {
  const t = await getT();
  const user = await getCurrentUser();
  const { trialDays } = await publicTerms();
  const dev = process.env.TAMDAN_DEV_TOOLS === "1" && process.env.NODE_ENV !== "production";

  const intro = (
    <>
      <h1 className="max-w-[13ch] text-balance text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl xl:text-7xl [&:lang(km)]:max-w-none [&:lang(km)]:leading-[1.45] lg:[&:lang(km)]:text-6xl">{t("welcome.title")}</h1>
      <p className="mt-5 max-w-[52ch] text-base text-white/85 sm:text-lg">{t("welcome.body")}</p>
      <p className="mt-6 hidden items-baseline gap-3 lg:flex">
        <span lang="km" className="text-3xl font-semibold text-brand-400">
          តាមដាន
        </span>
        <span className="text-white/85">{t("welcome.meaning")}</span>
      </p>
      <Link href="#how" className="mt-8 hidden min-h-11 items-center gap-2 font-medium text-white underline-offset-4 hover:underline lg:inline-flex">
        {t("welcome.seeHow")}
        <ArrowDown aria-hidden className="h-4 w-4" />
      </Link>
    </>
  );

  const card = user ? (
    <>
      <h2 className="text-xl font-semibold tracking-tight text-heading">{t("welcome.back", { name: user.display_name })}</h2>
      <p className="mt-1 text-sm text-ink-muted">{t("welcome.backBody")}</p>
      <LinkButton href="/home" size="lg" className="mt-5 w-full">
        {t("workspaces.title")}
      </LinkButton>
      <LinkButton href="/create" variant="secondary" className="mt-2 w-full">
        {t("landing.create")}
      </LinkButton>
    </>
  ) : (
    <>
      <h2 className="mb-4 text-xl font-semibold tracking-tight text-heading">{t("auth.signinTitle")}</h2>
      <SignInForm people={await demoPeople()} />
      {isDemoSite() && <p className="mt-3 text-sm text-ink-muted">{t("demoSite.note")}</p>}
      <p className="mt-2 text-center">
        <Link href="/forgot" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          {t("auth.forgot")}
        </Link>
      </p>
      {!isDemoSite() && (
        <div className="border-t border-line pt-5">
          <LinkButton href="/signup" variant="accent" size="lg" className="w-full">
            {t("welcome.newAccount")}
          </LinkButton>
        </div>
      )}
      <details className="mt-2 text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center justify-center text-ink-muted">{t("welcome.haveInvite")}</summary>
        <div className="pt-1">
          <PasteInviteForm />
        </div>
      </details>
    </>
  );

  const footer = (
    <footer className="border-t border-white/15 bg-navy-900 text-white">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-6 text-sm sm:px-8">
        <Wordmark light />
        <Link href="/pricing" className="inline-flex min-h-11 items-center text-white/85 hover:text-white">
          {t("subscription.pricing.title")}
        </Link>
        <Link href="/certificate" className="inline-flex min-h-11 items-center text-white/85 hover:text-white">
          {t("welcome.checkCertificate")}
        </Link>
        {(["privacy", "terms"] as const).map((k) => (
          <Link key={k} href={`/${k}`} className="inline-flex min-h-11 items-center text-white/85 hover:text-white">
            {t(`privacy.legal.${k}`)}
          </Link>
        ))}
        {dev && (
          <>
            <Link href="/dev/demo" className="inline-flex min-h-11 items-center text-white/85 hover:text-white">
              {t("dev.demo")}
            </Link>
            <Link href="/dev/inbox" className="inline-flex min-h-11 items-center text-white/85 hover:text-white">
              {t("dev.inbox")}
            </Link>
          </>
        )}
        <p className="w-full text-xs text-white/70">
          {t("landing.privacy")} {t("auth.simulated")}
        </p>
      </div>
    </footer>
  );

  return (
    <AuthScene intro={intro} card={card} footer={footer}>
      <section id="how" aria-labelledby="how-title" className="mx-auto w-full max-w-7xl scroll-mt-4 px-4 py-16 sm:px-8 lg:py-28">
        <h2 id="how-title" className={h2}>
          {t("welcome.demo.title")}
        </h2>
        <p className="mb-10 mt-4 max-w-[62ch] text-ink-muted sm:text-lg">{t("welcome.demo.body")}</p>
        <WelcomeDemo />
      </section>

      <section aria-labelledby="roles-title" className="bg-navy-50">
        <div className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-8 lg:py-28">
          <h2 id="roles-title" className={`${h2} mb-10`}>
            {t("welcome.roles.title")}
          </h2>
          <WelcomeRoles />
        </div>
      </section>

      <section aria-labelledby="facts-title" className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-8 lg:py-28">
        <h2 id="facts-title" className={h2}>
          {t("welcome.facts.title")}
        </h2>
        <dl className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-3">
          {(["language", "separate", "offline"] as const).map((k) => (
            <div key={k}>
              <dt className="text-lg font-semibold tracking-tight text-heading">{t(`welcome.facts.${k}.name`)}</dt>
              <dd className="mt-2 max-w-[44ch] text-ink-muted">{t(`welcome.facts.${k}.body`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="start-title" className="bg-navy-900 text-white">
        <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-16 sm:px-8 lg:grid-cols-2 lg:gap-16 lg:py-24">
          <div>
            <h2 id="start-title" className="max-w-[18ch] text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-5xl [&:lang(km)]:max-w-none [&:lang(km)]:leading-normal">
              {t("welcome.start.title")}
            </h2>
            <p className="mt-4 max-w-[48ch] text-white/85">{t("welcome.start.body", { days: trialDays })}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <LinkButton href={user ? "/create" : isDemoSite() ? "/signin" : "/signup"} variant="accent" size="lg">
                {t(user ? "landing.create" : isDemoSite() ? "demoSite.try" : "welcome.newAccount")}
              </LinkButton>
              <Link href="/pricing" className="inline-flex min-h-11 items-center px-3 font-medium underline-offset-4 hover:underline">
                {t("subscription.pricing.title")}
              </Link>
            </div>
          </div>
          <ol className="space-y-6">
            {[1, 2, 3].map((n) => (
              <li key={n} className="flex gap-4">
                <span aria-hidden className="w-8 shrink-0 text-3xl font-semibold leading-none tabular-nums text-brand-400">
                  {n}
                </span>
                <span>
                  <strong className="block font-semibold">{t(`welcome.start.step${n}`)}</strong>
                  <span className="mt-0.5 block max-w-[46ch] text-white/80">{t(`welcome.start.step${n}Body`)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </AuthScene>
  );
}
