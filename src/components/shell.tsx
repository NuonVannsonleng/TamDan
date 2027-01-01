"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Bell, BookOpenText, ChevronDown, Menu, MessageSquareHeart, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { Wordmark } from "./brand-client";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeChoice, ThemeToggle } from "./theme";
import { SignOutForm } from "./offline/sign-out";
import { useT } from "./i18n";
import { usePresence } from "./use-presence";
import { PlanBanner, PlanLock, type PlanLockState } from "./plan-lock";
import { NavMotion } from "./nav-motion";
import { Sheet } from "./sheet";
import { FeedbackSheet } from "./feedback";
import { InstitutionBadge, type SchoolView } from "./institution";
import { Tick, VerifiedButton } from "./verified";
import { Avatar, cx } from "./ui";
import { GROUP_ICONS, NAV_ICONS } from "./nav-icons";
import { Key, QuickSearch } from "./quick-search";
import { HUES } from "@/lib/hues";
import { verifiedKindKey } from "@/lib/verified";
import type { NavGroup, NavItem } from "@/server/nav";

export interface ShellProps {
  institution: SchoolView & { slug: string };
  user: { name: string; email: string };
  groups: NavGroup[];
  mobile: NavItem[];
  workspaces: { slug: string; name: string }[];
  unread: number;
  canSearch: boolean;
  signOut: () => Promise<void>;
  plan: PlanLockState;
  children: ReactNode;
}

/** The most specific menu item that contains the current page, so only one item is highlighted. */
function activeHref(pathname: string, items: { href: string }[], base: string): string | null {
  const hits = items.map((i) => i.href).filter((h) => (h === base ? pathname === base : pathname === h || pathname.startsWith(h + "/")));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

function WorkspaceSwitcher({ current, workspaces, collapsed }: { current: ShellProps["institution"]; workspaces: ShellProps["workspaces"]; collapsed: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const shown = usePresence(open, 110);
  useEffect(() => {
    const close = (e: globalThis.MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t("workspaces.switch")}: ${current.name}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-white hover:bg-white/10"
      >
        <InstitutionBadge name={current.name} logoUrl={current.logoUrl} accent={current.accent} />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <span className="truncate">{current.name}</span>
                {current.verifiedOn && <Tick className="h-4 w-4 [--color-tick:#2190cf]" />}
              </span>
              {current.verifiedOn && <span className="block truncate text-xs text-white/75">{t(verifiedKindKey(current.type))}</span>}
            </span>
            <ChevronDown aria-hidden className={cx("h-4 w-4 opacity-70 transition-transform duration-200 ease-out", open && "rotate-180")} />
          </>
        )}
      </button>
      {shown.mounted && (
        <div role="menu" inert={shown.closing} className={cx("absolute left-0 z-50 mt-1 w-64 origin-top-left rounded-2xl border border-line bg-card p-1.5 text-ink shadow-xl", shown.closing ? "animate-menu-out" : "animate-menu")}>
          <p className="px-3 py-1.5 text-xs font-medium text-ink-muted">{t("workspaces.switch")}</p>
          {workspaces.map((w) => (
            // Full navigation (not client routing) so no data from the previous workspace survives.
            <a
              key={w.slug}
              role="menuitem"
              href={`/w/${w.slug}`}
              aria-current={w.slug === current.slug ? "true" : undefined}
              className={cx("block rounded-md px-3 py-2 text-sm hover:bg-surface-2", w.slug === current.slug && "font-semibold text-brand-800")}
            >
              {w.name}
            </a>
          ))}
          <div className="my-1 border-t border-line" />
          <a role="menuitem" href="/home" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
            {t("workspaces.title")}
          </a>
          <a role="menuitem" href="/create" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
            {t("workspaces.createAnother")}
          </a>
        </div>
      )}
    </div>
  );
}

const FOLD_FROM = 13; // destinations; a shorter menu needs no folding
const MENU_KEY = "td.menu"; // which groups are open: a preference of this browser, no records

function NavList({ groups, base, collapsed }: { groups: NavGroup[]; base: string; collapsed: boolean }) {
  const t = useT();
  const id = useId();
  const all = groups.flatMap((g) => g.items);
  const current = activeHref(usePathname(), all, base);
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      setChoice(JSON.parse(localStorage.getItem(MENU_KEY) ?? "{}") ?? {});
    } catch {}
  }, []);
  const folds = !collapsed && all.length >= FOLD_FROM;

  const item = (it: NavItem, inside: boolean) => {
    const Icon = NAV_ICONS[it.icon];
    const active = it.href === current;
    return (
      <li key={it.href}>
        <Link
          href={it.href}
          aria-current={active ? "page" : undefined}
          title={collapsed ? (it.label ?? t(it.labelKey)) : undefined}
          className={cx(
            "relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm",
            // The marker grows beside the page you go to.
            "before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand-400 before:transition-transform before:duration-250 before:ease-out",
            active ? "before:scale-y-100" : "before:scale-y-0",
            active ? "bg-white/15 font-medium text-white" : "text-white/80 hover:bg-white/10 hover:text-white",
            inside && "pl-[42px]",
          )}
        >
          {!inside && <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />}
          {collapsed ? <span className="sr-only">{(it.label ?? t(it.labelKey))}</span> : <span className="truncate">{(it.label ?? t(it.labelKey))}</span>}
        </Link>
      </li>
    );
  };

  return (
    <nav aria-label={t("nav.mainNav")} className={folds ? "space-y-0.5" : "space-y-4"}>
      {groups.map((g) => {
        const here = g.items.some((it) => it.href === current);
        // The start page and groups of one need no heading to press.
        if (!folds || g.key === "overview" || g.items.length === 1)
          return (
            <div key={g.key}>
              {!collapsed && !folds && <p className="px-3 pb-1 text-xs font-medium text-white/65">{t(g.labelKey)}</p>}
              <ul className="space-y-0.5">{g.items.map((it) => item(it, false))}</ul>
            </div>
          );
        const open = choice[g.key] ?? here;
        const Icon = NAV_ICONS[GROUP_ICONS[g.key] ?? "checklist"];
        return (
          <div key={g.key}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`${id}-${g.key}`}
              onClick={() => {
                const next = { ...choice, [g.key]: !open };
                setChoice(next);
                localStorage.setItem(MENU_KEY, JSON.stringify(next));
              }}
              className={cx("flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10 hover:text-white", here ? "font-medium text-white" : "text-white/80")}
            >
              <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t(g.labelKey)}</span>
              <ChevronDown aria-hidden className={cx("h-4 w-4 shrink-0 opacity-70 transition-transform duration-200 ease-out", open && "rotate-180")} />
            </button>
            <div id={`${id}-${g.key}`} inert={!open} className={cx("grid transition-[grid-template-rows,opacity] duration-200 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
              <ul className="relative min-h-0 space-y-0.5 overflow-hidden before:absolute before:inset-y-1 before:left-[21px] before:w-px before:bg-white/15">{g.items.map((it) => item(it, true))}</ul>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/** The whole menu as tiles for a thumb. Each group has its own colour. */
function MenuTiles({ groups, base, onNavigate }: { groups: NavGroup[]; base: string; onNavigate: () => void }) {
  const t = useT();
  const current = activeHref(usePathname(), groups.flatMap((g) => g.items), base);
  return (
    <nav aria-label={t("nav.mainNav")} className="space-y-5">
      {groups.map((g, i) => (
        <div key={g.labelKey} data-hue={i % HUES}>
          <p className="mb-2 text-sm font-semibold text-heading">{t(g.labelKey)}</p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {g.items.map((it) => {
              const Icon = NAV_ICONS[it.icon];
              const active = it.href === current;
              return (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cx("flex h-full min-h-24 flex-col items-center gap-2 rounded-2xl px-1 py-2 text-center text-xs leading-tight active:scale-95", active ? "bg-hue-50 font-semibold text-hue-ink" : "text-ink hover:bg-surface-2")}
                  >
                    <span className={cx("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", active ? "avatar text-white" : "bg-hue-50 text-hue-ink")}>
                      <Icon aria-hidden className="h-6 w-6" />
                    </span>
                    <span className="hyphens-auto break-words">{(it.label ?? t(it.labelKey))}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function WorkspaceShell(p: ShellProps) {
  const t = useT();
  const pathname = usePathname();
  const base = `/w/${p.institution.slug}`;
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [toggled, setToggled] = useState(false); // only a press animates the sidebar, not a page load
  const menuShown = usePresence(menu, 110);
  const [search, setSearch] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const { canSearch } = p;
  useEffect(() => {
    if (!canSearch) return;
    const press = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch((s) => !s);
      }
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [canSearch]);
  /** Without JavaScript, or in a new tab, the box is a link to the search page. */
  const openSearch = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    setSearch(true);
  };
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [menu]);
  useEffect(() => {
    setCollapsed(localStorage.getItem("td.sidebar") === "collapsed");
  }, []);
  useEffect(() => setDrawer(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <Suspense>
        <NavMotion />
      </Suspense>
      <a href="#main" className="skip-link">
        {t("app.skip")}
      </a>
      {/* Desktop sidebar */}
      <aside className={cx("no-print sticky top-0 hidden h-dvh shrink-0 flex-col bg-navy-900 text-white lg:flex dark:border-r dark:border-line", collapsed ? "w-[72px]" : "w-64", toggled && "transition-[width] duration-220 ease-out")}>
        <div className={cx("flex items-center px-3 pt-4", collapsed ? "justify-center" : "justify-between")}>
          {!collapsed && (
            <Link href="/home" aria-label="TamDan">
              <Wordmark light />
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              const next = !collapsed;
              setCollapsed(next);
              setToggled(true);
              localStorage.setItem("td.sidebar", next ? "collapsed" : "open");
            }}
            className="rounded-md p-2 text-white/80 hover:bg-white/10"
            aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
          >
            {collapsed ? <PanelLeftOpen aria-hidden className="h-5 w-5" /> : <PanelLeftClose aria-hidden className="h-5 w-5" />}
          </button>
        </div>
        <div className="px-2 pt-3">
          <WorkspaceSwitcher current={p.institution} workspaces={p.workspaces} collapsed={collapsed} />
        </div>
        <div className="flex-1 overflow-y-auto px-2 py-4 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]">
          <NavList groups={p.groups} base={base} collapsed={collapsed} />
        </div>
        <div className="border-t border-white/10 p-2">
          <Link href={`${base}/guide`} title={collapsed ? t("guide.title") : undefined} className="flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/80 hover:bg-white/10 hover:text-white">
            <BookOpenText aria-hidden className="h-[18px] w-[18px] shrink-0" />
            <span className={collapsed ? "sr-only" : "truncate"}>{t("guide.title")}</span>
          </Link>
          <button
            type="button"
            onClick={() => setFeedback(true)}
            title={collapsed ? t("feedback.title") : undefined}
            className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-white/80 hover:bg-white/10 hover:text-white"
          >
            <MessageSquareHeart aria-hidden className="h-[18px] w-[18px] shrink-0" />
            <span className={collapsed ? "sr-only" : "truncate"}>{t("feedback.title")}</span>
          </button>
        </div>
      </aside>

      {/* Phones: everything else, opened with "More" */}
      <Sheet open={drawer} onClose={() => setDrawer(false)} label={t("nav.menu")} className="sm:w-[36rem]">
        <div className="mb-5 rounded-2xl bg-navy-900 p-1 dark:bg-navy-800">
          <WorkspaceSwitcher current={p.institution} workspaces={p.workspaces} collapsed={false} />
        </div>
        <MenuTiles groups={p.groups} base={base} onNavigate={() => setDrawer(false)} />
        <div className="mt-6 space-y-4 border-t border-line pt-4">
          <div className="grid grid-cols-2 gap-2">
            <Link href={`${base}/guide`} onClick={() => setDrawer(false)} className="flex min-h-12 items-center gap-2.5 rounded-2xl bg-brand-50 px-4 font-medium text-brand-800 active:scale-[0.98]">
              <BookOpenText aria-hidden className="h-5 w-5 shrink-0" />
              {t("guide.title")}
            </Link>
            <button
              type="button"
              onClick={() => {
                setDrawer(false);
                setFeedback(true);
              }}
              className="flex min-h-12 items-center gap-2.5 rounded-2xl bg-brand-50 px-4 text-left font-medium text-brand-800 active:scale-[0.98]"
            >
              <MessageSquareHeart aria-hidden className="h-5 w-5 shrink-0" />
              {t("feedback.title")}
            </button>
          </div>
          <ThemeChoice />
          <LanguageSwitcher />
        </div>
      </Sheet>

      {p.canSearch && <QuickSearch open={search} onClose={() => setSearch(false)} slug={p.institution.slug} groups={p.groups} suggested={p.mobile} />}

      <FeedbackSheet open={feedback} onClose={() => setFeedback(false)} slug={p.institution.slug} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-card/95 backdrop-blur no-print">
          <div className="flex items-center gap-2 px-3 py-2 sm:px-5">
            <span className="flex min-w-0 items-center gap-2 lg:hidden">
              <InstitutionBadge name={p.institution.name} logoUrl={p.institution.logoUrl} accent={p.institution.accent} />
              <span className="truncate text-sm font-semibold">{p.institution.name}</span>
              <VerifiedButton school={p.institution} />
            </span>
            {p.canSearch ? (
              <Link
                href={`${base}/search`}
                onClick={openSearch}
                data-opens
                aria-keyshortcuts="Control+K Meta+K"
                className="ml-auto hidden min-h-10 max-w-md flex-1 items-center gap-2.5 rounded-xl border border-line bg-surface px-3 text-sm text-ink-muted hover:border-brand-600 hover:text-ink sm:flex lg:ml-0"
              >
                <Search aria-hidden className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t("search.placeholder")}</span>
                <span aria-hidden className="hidden gap-1 md:flex">
                  <Key>Ctrl</Key>
                  <Key>K</Key>
                </span>
              </Link>
            ) : (
              <div className="flex-1" />
            )}
            <div className="ml-auto flex items-center gap-1">
              {p.canSearch && (
                <Link href={`${base}/search`} onClick={openSearch} data-opens className="rounded-md p-2 sm:hidden" aria-label={t("common.search")}>
                  <Search aria-hidden className="h-5 w-5" />
                </Link>
              )}
              <Link href={`${base}/inbox`} className="relative rounded-md p-2 hover:bg-surface-2" aria-label={`${t("nav.inbox")}${p.unread ? ` (${p.unread})` : ""}`}>
                <Bell aria-hidden className="h-5 w-5" />
                {p.unread > 0 && (
                  <span key={p.unread} className="absolute right-1 top-1 min-w-4 animate-pop rounded-full bg-danger-solid px-1 text-center text-[10px] font-semibold leading-4 text-white">
                    {p.unread > 99 ? "99+" : p.unread}
                  </span>
                )}
              </Link>
              <div className="hidden items-center gap-1 sm:flex">
                <ThemeToggle />
                <LanguageSwitcher />
              </div>
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  onClick={() => setMenu((m) => !m)}
                  className="flex items-center gap-2 rounded-md p-1.5 hover:bg-surface-2"
                  aria-label={t("auth.account")}
                >
                  <Avatar name={p.user.name} size="sm" />
                </button>
                {menuShown.mounted && (
                  <div role="menu" inert={menuShown.closing} className={cx("absolute right-0 z-50 mt-1 w-72 origin-top-right rounded-2xl border border-line bg-card p-1.5 shadow-xl", menuShown.closing ? "animate-menu-out" : "animate-menu")}>
                    <div className="flex items-center gap-3 px-3 py-2">
                      <Avatar name={p.user.name} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{p.user.name}</p>
                        <p className="truncate text-xs text-ink-muted">{p.user.email}</p>
                      </div>
                    </div>
                    <a role="menuitem" href="/account" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
                      {t("auth.account")}
                    </a>
                    <a role="menuitem" href="/home" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
                      {t("workspaces.title")}
                    </a>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        setFeedback(true);
                      }}
                      className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-2"
                    >
                      {t("feedback.title")}
                    </button>
                    <div className="my-1 border-y border-line px-3 py-2">
                      <ThemeChoice menu />
                    </div>
                    <SignOutForm action={p.signOut}>
                      <button role="menuitem" className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-2">
                        {t("common.signOut")}
                      </button>
                    </SignOutForm>
                  </div>
                )}
              </div>
            </div>
          </div>
          {p.institution.isDemo && (
            <p className="bg-warn-50 px-4 py-1 text-center text-xs text-warn">{t("common.demoData")}</p>
          )}
        </header>
        <PlanLock state={p.plan}>
        <PlanBanner />

        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 pb-28 sm:px-6 lg:pb-8 print-full">
          {p.children}
        </main>
        </PlanLock>

        {/* Mobile bottom navigation */}
        <nav aria-label={t("nav.mobileNav")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden no-print">
          <ul className="flex">
            {p.mobile.map((it) => {
              const Icon = NAV_ICONS[it.icon];
              const active = it.href === activeHref(pathname, p.mobile, base);
              return (
                <li key={it.href} className="flex-1">
                  <Link
                    href={it.href}
                    aria-current={active ? "page" : undefined}
                    className={cx("flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px]", active ? "text-brand-700" : "text-ink-muted")}
                  >
                    <span className="relative flex h-7 w-12 items-center justify-center">
                      <span aria-hidden className={cx("absolute inset-0 rounded-full bg-brand-100 transition-[scale,opacity] duration-220 ease-out", active ? "scale-x-100 opacity-100" : "scale-x-50 opacity-0")} />
                      <Icon aria-hidden className="relative h-5 w-5" />
                    </span>
                    <span className="max-w-full truncate">{(it.label ?? t(it.labelKey))}</span>
                  </Link>
                </li>
              );
            })}
            <li className="flex-1">
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] text-ink-muted"
              >
                <span className="flex h-7 items-center">
                  <Menu aria-hidden className="h-5 w-5" />
                </span>
                {t("nav.more")}
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </div>
  );
}
