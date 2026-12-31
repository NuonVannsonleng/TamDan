import Link from "next/link";
import { cx } from "./ui";
import { Wordmark } from "./brand-client";
export { Wordmark };
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme";
import { getT } from "@/server/i18n";

export async function PublicShell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  const t = await getT();
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="skip-link">
        {t("app.skip")}
      </a>
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" aria-label="TamDan">
            <Wordmark />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <LanguageSwitcher />
          </div>
        </div>
      </header>
      <main id="main" className={cx("page-enter mx-auto w-full flex-1 px-4 py-8 sm:py-12", wide ? "max-w-5xl" : "max-w-md")}>
        {children}
      </main>
      <footer className="border-t border-line print:hidden">
        <nav aria-label="TamDan" className="mx-auto flex max-w-5xl flex-wrap gap-x-6 px-4 py-2 text-sm">
          {(["privacy", "terms"] as const).map((k) => (
            <Link key={k} href={`/${k}`} className="inline-flex min-h-11 items-center text-ink-muted hover:text-ink">
              {t(`privacy.legal.${k}`)}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
