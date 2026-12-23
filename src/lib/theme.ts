// Light and dark. The choice is a cookie, so the server can put it in the first HTML. Without a choice
// ("system") the page follows the device; globals.css does that without any script.
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "td_theme";
const YEAR = 365 * 24 * 60 * 60;

export const asTheme = (v: string | undefined | null): Theme => (v === "light" || v === "dark" ? v : "system");

const root = () => document.documentElement;
const listeners = new Set<() => void>();

/** What the page shows now, as chosen. */
export const currentTheme = (): Theme => asTheme(root().dataset.theme);
export const looksDark = (t: Theme = currentTheme()) => (t === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : t === "dark");

export function onThemeChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function show(t: Theme) {
  if (t === "system") delete root().dataset.theme;
  else root().dataset.theme = t;
  listeners.forEach((fn) => fn());
}

/** Takes over a choice made in another tab, or on a page that was served without cookies (/offline). */
export function syncTheme() {
  const saved = asTheme(document.cookie.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`))?.[1]);
  if (saved !== currentTheme()) show(saved);
}

/** Saves the choice and shows it. The new colours spread from `from`, the button that was pressed. */
export function chooseTheme(t: Theme, from: Element) {
  document.cookie = `${THEME_COOKIE}=${t}; path=/; max-age=${t === "system" ? 0 : YEAR}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  const changes = looksDark(t) !== looksDark();
  if (!changes || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return show(t);
  const b = from.getBoundingClientRect();
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root().classList.add("theme-change");
  const change = document.startViewTransition(() => show(t));
  change.ready
    .then(() => root().animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 420, easing: "cubic-bezier(0.4, 0, 0.2, 1)", pseudoElement: "::view-transition-new(root)" }))
    .catch(() => {}); // skipped, for example by a second press: the colours are right anyway
  void change.finished.finally(() => root().classList.remove("theme-change"));
}
