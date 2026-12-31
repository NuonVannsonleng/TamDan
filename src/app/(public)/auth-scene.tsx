// The entrance to TamDan: the welcome page, sign in, sign up and password pages share this stage, so
// moving between them feels like staying in one place. The D of the logo wraps the form like a doorway.
import Link from "next/link";
import { Wordmark } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme";
import { cx } from "@/components/ui";
import { getT } from "@/server/i18n";
import { LOGO_CYAN, LOGO_BLUE, MARK_D } from "@/lib/logo";

/** The logo's D, drawn once from the top arm round to the tip of the page. Decoration only. */
function Doorway({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="285 -4 482 543" className={className}>
      <defs>
        <linearGradient id="door" gradientUnits="userSpaceOnUse" x1="640" y1="0" x2="380" y2="535">
          <stop stopColor={LOGO_BLUE} />
          <stop offset="1" stopColor={LOGO_CYAN} />
        </linearGradient>
        <mask id="door-draw" maskUnits="userSpaceOnUse" x="285" y="-4" width="482" height="543">
          <path className="door-stroke" pathLength={1} d="M330 52H494A215.5 215.5 0 0 1 494 483H347C352 345 455 232 606 192" fill="none" stroke="#fff" strokeWidth="150" strokeMiterlimit="10" />
          <rect className="door-full" x="285" y="-4" width="482" height="543" fill="#fff" />
        </mask>
      </defs>
      <path d={MARK_D} fill="url(#door)" mask="url(#door-draw)" />
    </svg>
  );
}

export async function AuthScene({ intro, card, note, children, footer }: { intro: React.ReactNode; card: React.ReactNode; note?: React.ReactNode; children?: React.ReactNode; footer?: React.ReactNode }) {
  const t = await getT();
  return (
    <div className="relative flex min-h-dvh flex-col bg-card dark:bg-surface">
      <a href="#main" className="skip-link text-ink">
        {t("app.skip")}
      </a>
      <header className="absolute inset-x-0 top-0 z-10 text-white">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <Link href="/" aria-label={t("welcome.home")} className="inline-flex min-h-11 items-center">
            <Wordmark light />
          </Link>
          <div className="flex items-center gap-2 sm:gap-6">
            <Link href="/pricing" className="hidden min-h-11 items-center text-sm text-white/85 hover:text-white sm:inline-flex">
              {t("subscription.pricing.title")}
            </Link>
            <div className="flex items-center gap-1">
              <ThemeToggle onNavy />
              <LanguageSwitcher dark />
            </div>
          </div>
        </div>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        <div className={cx("relative isolate flex flex-col overflow-hidden bg-navy-900 pt-19 text-white", !children && "flex-1")}>
          <div className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-x-10 gap-y-8 px-4 pb-16 pt-4 sm:px-8 lg:grid-cols-[minmax(0,1fr)_30rem] lg:min-h-[43rem] lg:pb-24 lg:pt-10 xl:grid-cols-[minmax(0,1fr)_33rem]">
            <div className="min-w-0">{intro}</div>
            <div className="relative mx-auto w-full max-w-md lg:max-w-[24rem] lg:justify-self-start">
              <Doorway className="absolute -right-[11.5rem] -top-12 -z-10 h-[calc(100%+8rem)] min-h-[42rem] w-auto max-w-none max-lg:-right-40 max-lg:-top-5 max-lg:h-[calc(100%+6rem)] max-lg:min-h-0" />
              <div className="door-card rounded-2xl bg-card p-5 text-ink shadow-[0_24px_60px_-12px_rgb(6_16_36/0.55)] sm:p-7">{card}</div>
              {(note || !footer) && (
                <div className="mt-3 rounded-lg bg-navy-900/80 px-3 py-2 text-xs text-white/85">
                  {note}
                  {!footer && (
                    <nav aria-label="TamDan" className="flex flex-wrap gap-x-5 text-sm">
                      {(["privacy", "terms"] as const).map((k) => (
                        <Link key={k} href={`/${k}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-white hover:underline">
                          {t(`privacy.legal.${k}`)}
                        </Link>
                      ))}
                    </nav>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
        {children}
      </main>
      {footer}
    </div>
  );
}
