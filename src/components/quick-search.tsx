"use client";
// Quick search: Ctrl+K, or a press on the search box, opens any person, class or page. Pages are found
// in the menu this person already has; people and classes come from the server, which checks access.
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CornerDownLeft, Loader2, Search } from "lucide-react";
import { quickSearchAction } from "@/app/w/[slug]/search/actions";
import type { QuickResults } from "@/server/services/quick-search";
import type { NavGroup, NavItem } from "@/server/nav";
import { hueOf } from "@/lib/hues";
import { useT } from "./i18n";
import { NAV_ICONS } from "./nav-icons";
import { PersonLink } from "./person-link";
import { usePresence } from "./use-presence";
import { Avatar, ClassTile, cx } from "./ui";

const WAIT = 160; // milliseconds after the last key

export function QuickSearch({ open, onClose, slug, groups, suggested }: { open: boolean; onClose: () => void; slug: string; groups: NavGroup[]; suggested: NavItem[] }) {
  const { mounted, closing } = usePresence(open, 140); // .palette in motion.css
  return mounted ? <Palette closing={closing} onClose={onClose} slug={slug} groups={groups} suggested={suggested} /> : null;
}

function Palette({ closing, onClose, slug, groups, suggested }: { closing: boolean; onClose: () => void; slug: string; groups: NavGroup[]; suggested: NavItem[] }) {
  const t = useT();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ q: string; r: QuickResults } | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const q = text.trim();
  const base = `/w/${slug}`;

  useEffect(() => {
    const d = ref.current;
    const from = document.activeElement;
    if (d && !d.open) d.showModal();
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    setFailed(false);
    if (!q) return setFound(null);
    let stale = false;
    const id = setTimeout(async () => {
      const res = await quickSearchAction(slug, q).catch(() => null);
      if (stale) return;
      if (res?.ok) setFound({ q, r: res.data });
      else setFailed(true);
    }, WAIT);
    return () => {
      stale = true;
      clearTimeout(id);
    };
  }, [q, slug]);

  const pages = useMemo(() => {
    if (!q) return suggested;
    const words = q.toLowerCase().split(/\s+/);
    return groups
      .flatMap((g) => g.items.map((it) => ({ it, name: (it.label ?? t(it.labelKey)).toLowerCase(), group: t(g.labelKey).toLowerCase() })))
      .filter((x) => words.every((w) => x.name.includes(w) || x.group.includes(w)))
      .sort((a, b) => Number(b.name.startsWith(words[0]!)) - Number(a.name.startsWith(words[0]!)))
      .slice(0, 6)
      .map((x) => x.it);
  }, [q, groups, suggested, t]);

  const waiting = !!q && !failed && found?.q !== q;
  // Older answers stay until the new one is there, so the list doesn't blink on every key.
  const r = q ? found?.r : undefined;
  const students = r?.people.filter((p) => p.kind === "student") ?? [];
  const employees = r?.people.filter((p) => p.kind === "employee") ?? [];
  const classes = r?.classes ?? [];
  const nothing = !!q && !waiting && !failed && !pages.length && !students.length && !employees.length && !classes.length;

  const options = () => [...(list.current?.querySelectorAll<HTMLAnchorElement>("[role=option]") ?? [])];
  useEffect(() => setAt(0), [q]);
  // The chosen row is marked in the page itself: rows come from four sources and keep their own markup.
  useEffect(() => {
    const all = options();
    const n = Math.min(at, all.length - 1);
    all.forEach((el, i) => el.setAttribute("aria-selected", String(i === n)));
    const input = ref.current?.querySelector("input");
    if (all[n]) input?.setAttribute("aria-activedescendant", all[n].id);
    else input?.removeAttribute("aria-activedescendant");
  });

  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const all = options();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!all.length) return;
      const n = (Math.min(at, all.length - 1) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      setAt(n);
      all[n]!.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      all[Math.min(at, all.length - 1)]?.click();
    }
  };

  let n = 0;
  const row = () => ({
    id: `${id}-${n++}`,
    role: "option" as const,
    tabIndex: -1,
    onClick: onClose,
    onMouseMove: (e: { currentTarget: HTMLElement }) => setAt(options().indexOf(e.currentTarget as HTMLAnchorElement)),
    className: "flex min-h-12 items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink aria-selected:bg-brand-50 aria-selected:text-heading",
  });
  const group = (key: string, title: string, children: ReactNode) => (
    <div role="group" aria-labelledby={`${id}-${key}`} className="mb-2">
      <p id={`${id}-${key}`} className="px-3 pb-1 pt-2 text-xs font-semibold text-ink-muted">
        {title}
      </p>
      {children}
    </div>
  );
  const person = (p: QuickResults["people"][number]) => (
    <PersonLink key={p.id} href={`${base}/${p.kind}s/${p.id}`} person={p} {...row()}>
      <Avatar name={p.name} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{p.name}</span>
        {p.localName && p.localName !== p.name && (
          <span lang="km" className="ml-2 text-ink-muted">
            {p.localName}
          </span>
        )}
      </span>
      <span className="max-w-[40%] shrink-0 truncate text-xs text-ink-muted">
        {p.status === "active" ? p.detail : t(p.kind === "student" ? `people.status.${p.status}` : `people.employees.status.${p.status}`)}
      </span>
    </PersonLink>
  );

  return (
    <dialog
      ref={ref}
      aria-label={t("search.title")}
      data-closing={closing || undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="palette no-print bg-card text-ink"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div className="flex items-center gap-3 border-b border-line px-4 focus-within:border-brand-600">
          {waiting ? <Loader2 aria-hidden className="h-5 w-5 shrink-0 animate-spin text-brand-700" /> : <Search aria-hidden className="h-5 w-5 shrink-0 text-ink-muted" />}
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-label={t("search.quickLabel")}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={100}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={keys}
            placeholder={t("search.quickPlaceholder")}
            className="min-h-14 w-full min-w-0 bg-transparent text-base outline-none! placeholder:text-ink-muted"
          />
          <button type="button" onClick={onClose} className="-mr-2 min-h-11 shrink-0 rounded-lg px-2 text-sm font-medium text-brand-700 hover:underline">
            {t("common.close")}
          </button>
        </div>
        <div ref={list} id={`${id}-list`} role="listbox" aria-label={t("search.title")} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {students.length > 0 && group("students", t("search.students"), students.map(person))}
          {employees.length > 0 && group("employees", t("search.employees"), employees.map(person))}
          {classes.length > 0 &&
            group(
              "classes",
              t("search.classes"),
              classes.map((c) => (
                <Link key={c.id} href={`${base}/classes/${c.id}`} {...row()}>
                  <ClassTile name={c.name} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                  <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-muted">{c.detail}</span>
                </Link>
              )),
            )}
          {pages.length > 0 &&
            group(
              "pages",
              t(q ? "search.pages" : "search.goTo"),
              pages.map((it) => {
                const Icon = NAV_ICONS[it.icon];
                return (
                  <Link key={it.href} href={it.href} {...row()}>
                    <span data-hue={hueOf(it.icon)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-hue-50 text-hue-ink">
                      <Icon aria-hidden className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{(it.label ?? t(it.labelKey))}</span>
                  </Link>
                );
              }),
            )}
          {r?.more && (
            <Link href={`${base}/search?q=${encodeURIComponent(q)}`} {...row()}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-ink-muted">
                <Search aria-hidden className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-brand-700">{t("search.all", { q })}</span>
            </Link>
          )}
        </div>
        <p role="status" className={cx("px-5 text-sm text-ink-muted", (nothing || failed) && "pb-8 pt-2 text-center")}>
          {failed ? t("search.failed") : nothing ? t("search.noResults", { q }) : ""}
        </p>
        <p aria-hidden className="hidden items-center gap-4 border-t border-line px-4 py-2 text-xs text-ink-muted sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <Key>↑</Key>
            <Key>↓</Key>
            {t("search.keysMove")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Key>
              <CornerDownLeft className="h-3 w-3" />
            </Key>
            {t("search.keysOpen")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Key>Esc</Key>
            {t("search.keysClose")}
          </span>
        </p>
      </div>
    </dialog>
  );
}

export function Key({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-surface px-1 font-sans text-[11px] font-medium text-ink-muted">{children}</kbd>;
}
