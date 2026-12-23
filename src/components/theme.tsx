"use client";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { THEMES, chooseTheme, currentTheme, looksDark, onThemeChange, syncTheme, type Theme } from "@/lib/theme";
import { useT } from "./i18n";
import { cx } from "./ui";

const ICONS = { light: Sun, dark: Moon, system: Monitor };
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Keeps open pages and tabs in step with the saved choice. */
export function ThemeSync() {
  useBeforePaint(syncTheme, []);
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && syncTheme();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
    };
  }, []);
  return null;
}

/** One press: from light to dark or back. The stylesheet picks the icon and the name, so both are right before any script runs. */
export function ThemeToggle({ onNavy }: { onNavy?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={(e) => chooseTheme(looksDark() ? "light" : "dark", e.currentTarget)}
      className={cx("inline-flex h-10 w-10 items-center justify-center rounded-md", onNavy ? "text-white/90 hover:bg-white/10" : "text-ink-muted hover:bg-surface-2")}
    >
      <Moon aria-hidden className="h-5 w-5 dark:hidden" />
      <Sun aria-hidden className="hidden h-5 w-5 dark:block" />
      <span className="dark:hidden">
        <span className="sr-only">{t("theme.toDark")}</span>
      </span>
      <span className="hidden dark:inline">
        <span className="sr-only">{t("theme.toLight")}</span>
      </span>
    </button>
  );
}

/** Light, dark, or whatever the device uses. `menu` is for use inside a role="menu", `labelled` where a heading already names it. */
export function ThemeChoice({ onNavy, menu, labelled }: { onNavy?: boolean; menu?: boolean; labelled?: boolean }) {
  const t = useT();
  const theme = useSyncExternalStore<Theme>(onThemeChange, currentTheme, () => "system");
  return (
    <div role="group" aria-label={t("theme.label")}>
      {!labelled && (
        <p aria-hidden className={cx("mb-1.5 text-xs", onNavy ? "text-white/80" : "text-ink-muted")}>
          {t("theme.label")}
        </p>
      )}
      <div className={cx("grid grid-cols-3 gap-1 rounded-lg p-1", onNavy ? "bg-white/10" : "bg-surface-2")}>
        {THEMES.map((v) => {
          const Icon = ICONS[v];
          const on = v === theme;
          return (
            <button
              key={v}
              type="button"
              {...(menu ? { role: "menuitemradio", "aria-checked": on } : { "aria-pressed": on })}
              onClick={(e) => chooseTheme(v, e.currentTarget)}
              className={cx(
                "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-xs",
                onNavy ? (on ? "bg-white/20 font-medium text-white" : "text-white/85 hover:bg-white/10") : on ? "bg-card font-medium text-brand-800 shadow-sm dark:bg-navy-700 dark:text-white" : "text-ink-muted hover:text-ink",
              )}
            >
              <Icon aria-hidden className="h-4 w-4" />
              {t(`theme.${v}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
