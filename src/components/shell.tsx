"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BookOpen,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  Award,
  BookOpenCheck,
  ClipboardCheck,
  ClipboardList,
  FileBarChart,
  FilePlus2,
  FileText,
  GraduationCap,
  Home,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Mail,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  UserRound,
  UserRoundPlus,
  Users,
  UsersRound,
  X,
  Landmark,
  ReceiptText,
  Banknote,
  Scale,
  Wallet,
  Layers,
  HandCoins,
  Clock,
  FileSignature,
  Calculator,
  CalendarOff,
  CalendarCheck,
  UserRoundCheck,
  LibraryBig,
  Boxes,
  Bus,
  Route,
  BedDouble,
  CalendarHeart,
  BadgeCheck,
  LifeBuoy,
  Headset,
  Send,
  BellRing,
  CreditCard,
  Plug,
  type LucideIcon,
} from "lucide-react";
import { Wordmark } from "./brand-client";
import { LanguageSwitcher } from "./language-switcher";
import { SignOutForm } from "./offline/sign-out";
import { useT } from "./i18n";
import { PlanBanner, PlanLock, type PlanLockState } from "./plan-lock";
import { cx } from "./ui";
import type { IconName, NavGroup, NavItem } from "@/server/nav";

const ICONS: Record<IconName, LucideIcon> = {
  subscription: CreditCard,
  integrations: Plug,
  home: Home,
  dashboard: LayoutDashboard,
  checklist: ListChecks,
  students: Users,
  employees: UsersRound,
  guardians: ShieldCheck,
  classes: BookOpen,
  calendar: CalendarRange,
  timetable: CalendarDays,
  attendance: ClipboardCheck,
  registers: ClipboardList,
  inbox: Inbox,
  megaphone: Megaphone,
  reports: FileBarChart,
  settings: Settings,
  members: ShieldCheck,
  mail: Mail,
  audit: ScrollText,
  learners: UserRound,
  gradebook: BookOpenCheck,
  assignments: FileText,
  progression: GraduationCap,
  registration: FilePlus2,
  competencies: Award,
  admissions: UserRoundPlus,
  finance: Landmark,
  invoices: ReceiptText,
  feePlans: Layers,
  scholarships: HandCoins,
  payments: Banknote,
  reconciliation: Scale,
  fees: Wallet,
  staffAttendance: Clock,
  contracts: FileSignature,
  payroll: Calculator,
  leave: CalendarOff,
  leaveRequests: CalendarCheck,
  cover: UserRoundCheck,
  library: LibraryBig,
  inventory: Boxes,
  transport: Bus,
  trips: Route,
  dormitories: BedDouble,
  events: CalendarHeart,
  certificates: BadgeCheck,
  help: LifeBuoy,
  helpQueue: Headset,
  messages: Send,
  notifications: BellRing,
};

export interface ShellProps {
  institution: { name: string; slug: string; logoUrl: string | null; accent: string | null; isDemo: boolean };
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

function InstitutionBadge({ name, logoUrl, accent }: { name: string; logoUrl: string | null; accent: string | null }) {
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-teal-700 text-sm font-semibold text-white"
      style={accent ? { background: accent } : undefined}
    >
      {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-cover" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function WorkspaceSwitcher({ current, workspaces, collapsed }: { current: ShellProps["institution"]; workspaces: ShellProps["workspaces"]; collapsed: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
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
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{current.name}</span>
            <ChevronDown aria-hidden className="h-4 w-4 opacity-70" />
          </>
        )}
      </button>
      {open && (
        <div role="menu" className="absolute left-0 z-50 mt-1 w-64 rounded-lg border border-line bg-white p-1 text-ink shadow-lg">
          <p className="px-3 py-1.5 text-xs font-medium uppercase text-ink-muted">{t("workspaces.switch")}</p>
          {workspaces.map((w) => (
            // Full navigation (not client routing) so no data from the previous workspace survives.
            <a
              key={w.slug}
              role="menuitem"
              href={`/w/${w.slug}`}
              aria-current={w.slug === current.slug ? "true" : undefined}
              className={cx("block rounded-md px-3 py-2 text-sm hover:bg-surface-2", w.slug === current.slug && "font-semibold text-teal-800")}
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

function NavList({ groups, base, collapsed, onNavigate }: { groups: NavGroup[]; base: string; collapsed: boolean; onNavigate?: () => void }) {
  const t = useT();
  const pathname = usePathname();
  const current = activeHref(pathname, groups.flatMap((g) => g.items), base);
  return (
    <nav aria-label={t("nav.mainNav")} className="space-y-4">
      {groups.map((g) => (
        <div key={g.key}>
          {!collapsed && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/55">{t(g.labelKey)}</p>}
          <ul className="space-y-0.5">
            {g.items.map((it) => {
              const Icon = ICONS[it.icon];
              const active = it.href === current;
              return (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    title={collapsed ? t(it.labelKey) : undefined}
                    className={cx(
                      "flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm",
                      active ? "bg-white/15 font-medium text-white" : "text-white/80 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
                    {collapsed ? <span className="sr-only">{t(it.labelKey)}</span> : <span className="truncate">{t(it.labelKey)}</span>}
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
  useEffect(() => {
    setCollapsed(localStorage.getItem("td.sidebar") === "collapsed");
  }, []);
  useEffect(() => setDrawer(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="skip-link">
        {t("app.skip")}
      </a>
      {/* Desktop sidebar */}
      <aside className={cx("no-print sticky top-0 hidden h-dvh shrink-0 flex-col bg-navy-900 text-white lg:flex", collapsed ? "w-[72px]" : "w-64")}>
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
        <div className="flex-1 overflow-y-auto px-2 py-4">
          <NavList groups={p.groups} base={base} collapsed={collapsed} />
        </div>
      </aside>

      {/* Mobile drawer ("More") */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t("nav.menu")}>
          <button className="absolute inset-0 bg-black/40" aria-label={t("common.close")} onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[85%] max-w-xs flex-col bg-navy-900 text-white">
            <div className="flex items-center justify-between px-3 pt-4">
              <Wordmark light />
              <button className="rounded-md p-2 hover:bg-white/10" onClick={() => setDrawer(false)} aria-label={t("common.close")}>
                <X aria-hidden className="h-5 w-5" />
              </button>
            </div>
            <div className="px-2 pt-3">
              <WorkspaceSwitcher current={p.institution} workspaces={p.workspaces} collapsed={false} />
            </div>
            <div className="flex-1 overflow-y-auto px-2 py-4">
              <NavList groups={p.groups} base={base} collapsed={false} onNavigate={() => setDrawer(false)} />
            </div>
            <div className="border-t border-white/10 p-3">
              <LanguageSwitcher dark />
            </div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur no-print">
          <div className="flex items-center gap-2 px-3 py-2 sm:px-5">
            <button className="rounded-md p-2 lg:hidden" onClick={() => setDrawer(true)} aria-label={t("nav.menu")}>
              <Menu aria-hidden className="h-5 w-5" />
            </button>
            <span className="flex min-w-0 items-center gap-2 lg:hidden">
              <InstitutionBadge name={p.institution.name} logoUrl={p.institution.logoUrl} accent={p.institution.accent} />
              <span className="truncate text-sm font-semibold">{p.institution.name}</span>
            </span>
            {p.canSearch ? (
              <form action={`${base}/search`} role="search" className="ml-auto hidden max-w-md flex-1 sm:block lg:ml-0">
                <label className="relative block">
                  <span className="sr-only">{t("common.search")}</span>
                  <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                  <input
                    name="q"
                    type="search"
                    placeholder={t("search.placeholder")}
                    className="min-h-10 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm"
                  />
                </label>
              </form>
            ) : (
              <div className="flex-1" />
            )}
            <div className="ml-auto flex items-center gap-1">
              {p.canSearch && (
                <Link href={`${base}/search`} className="rounded-md p-2 sm:hidden" aria-label={t("common.search")}>
                  <Search aria-hidden className="h-5 w-5" />
                </Link>
              )}
              <Link href={`${base}/inbox`} className="relative rounded-md p-2 hover:bg-surface-2" aria-label={`${t("nav.inbox")}${p.unread ? ` (${p.unread})` : ""}`}>
                <Bell aria-hidden className="h-5 w-5" />
                {p.unread > 0 && (
                  <span className="absolute right-1 top-1 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-4 text-white">
                    {p.unread > 99 ? "99+" : p.unread}
                  </span>
                )}
              </Link>
              <div className="hidden sm:block">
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
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-100 text-sm font-semibold text-navy-900">
                    {p.user.name.slice(0, 1).toUpperCase()}
                  </span>
                </button>
                {menu && (
                  <div role="menu" className="absolute right-0 z-50 mt-1 w-60 rounded-lg border border-line bg-white p-1 shadow-lg">
                    <div className="px-3 py-2">
                      <p className="truncate text-sm font-medium">{p.user.name}</p>
                      <p className="truncate text-xs text-ink-muted">{p.user.email}</p>
                    </div>
                    <a role="menuitem" href="/account" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
                      {t("auth.account")}
                    </a>
                    <a role="menuitem" href="/home" className="block rounded-md px-3 py-2 text-sm hover:bg-surface-2">
                      {t("workspaces.title")}
                    </a>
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
        <nav aria-label={t("nav.mobileNav")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden no-print">
          <ul className="flex">
            {p.mobile.map((it) => {
              const Icon = ICONS[it.icon];
              const active = it.href === activeHref(pathname, p.mobile, base);
              return (
                <li key={it.href} className="flex-1">
                  <Link
                    href={it.href}
                    aria-current={active ? "page" : undefined}
                    className={cx("flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px]", active ? "text-teal-700" : "text-ink-muted")}
                  >
                    <Icon aria-hidden className="h-5 w-5" />
                    <span className="max-w-full truncate">{t(it.labelKey)}</span>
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
                <Menu aria-hidden className="h-5 w-5" />
                {t("nav.more")}
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </div>
  );
}
