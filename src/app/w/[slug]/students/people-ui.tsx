// Shared presentational helpers for the People area (students, employees, learners, search).
// Server-safe: no hooks. Statuses always pair text with an icon.
import { ViewTransition, type ReactNode } from "react";
import Link from "next/link";
import { Archive, CheckCircle2, CircleSlash, GraduationCap, LogOut, Mail, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { Badge, cx, type BadgeTone } from "@/components/ui";
import { PersonAvatar, type PersonKind } from "@/components/person";
import { PersonLink } from "@/components/person-link";
import type { TFn } from "@/lib/i18n";

const STUDENT_STATUS: Record<string, { tone: BadgeTone; icon: LucideIcon }> = {
  active: { tone: "ok", icon: CheckCircle2 },
  withdrawn: { tone: "warn", icon: LogOut },
  graduated: { tone: "brand", icon: GraduationCap },
  archived: { tone: "neutral", icon: Archive },
};

export function StudentStatusBadge({ status, t }: { status: string; t: TFn }) {
  const s = STUDENT_STATUS[status] ?? STUDENT_STATUS.archived;
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`people.status.${status}`)}
    </Badge>
  );
}

export function EmployeeStatusBadge({ status, t }: { status: string; t: TFn }) {
  return status === "active" ? (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("people.employees.status.active")}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={LogOut}>
      {t("people.employees.status.offboarded")}
    </Badge>
  );
}

/** Account state of a person record. "No account" is normal, never an error. */
export function AccountBadge({ status, t }: { status: "active" | "invited" | "none"; t: TFn }) {
  if (status === "active")
    return (
      <Badge tone="navy" icon={UserCheck}>
        {t("people.account.active")}
      </Badge>
    );
  if (status === "invited")
    return (
      <Badge tone="brand" icon={Mail}>
        {t("people.account.invited")}
      </Badge>
    );
  return (
    <Badge tone="neutral" icon={UserX}>
      {t("people.account.none")}
    </Badge>
  );
}

export function YesNo({ value, t }: { value: boolean; t: TFn }) {
  return value ? (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("common.yes")}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={CircleSlash}>
      {t("common.no")}
    </Badge>
  );
}

/**
 * The first cell of a row in a list of people. The link covers the whole row (the row is `relative`),
 * and on phones the line below the name holds what the other columns show on larger screens.
 */
export function PersonCell({ kind, id, href, name, localName, badge, small }: { kind: PersonKind; id: string; href: string; name: string; localName: string | null; badge?: ReactNode; small?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <PersonAvatar kind={kind} id={id} name={name} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <PersonLink person={{ kind, id, name }} href={href} className="break-words font-medium text-ink after:absolute after:inset-0">
            {name}
          </PersonLink>
          {localName && localName !== name && (
            <span className="text-ink-muted" lang="km">
              {localName}
            </span>
          )}
          {badge}
        </p>
        {small && <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted sm:hidden">{small}</div>}
      </div>
    </div>
  );
}
/** Rows of people: short, and the same markup on every screen. Give extra columns `wideOnly`. */
export const personRow = "group relative [&>td]:py-2 [&>td]:align-middle last:[&>td]:border-0";
export const wideOnly = "hidden sm:table-cell";
export const PeopleTable = ({ caption, children }: { caption: string; children: ReactNode }) => (
  <div className="overflow-x-auto rounded-t-2xl">
    <table className="w-full border-collapse text-left text-sm [&_tbody_tr:hover]:bg-surface-2 [&_tbody_tr]:transition-colors">
      <caption className="sr-only">{caption}</caption>
      {children}
    </table>
  </div>
);

/** Same look as the form kit's inputs, usable in server components (plain GET filter forms). */
export const fieldCls =
  "block w-full rounded-xl border border-line bg-card px-3 py-2 text-base sm:text-sm text-ink placeholder:text-ink-muted/70 min-h-11";

/** Format an ISO date (YYYY-MM-DD) without shifting it across time zones. */
export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

export function fmtDateTime(v: Date | string | null | undefined, locale: string, timeZone: string): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(d);
}

/** Build a URL with search params, dropping empty values. */
export function hrefWith(base: string, params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

export function Pagination({
  page,
  pageSize,
  total,
  href,
  t,
}: {
  page: number;
  pageSize: number;
  total: number;
  href: (page: number) => string;
  t: TFn;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const linkCls = "inline-flex min-h-11 items-center rounded-lg border border-line bg-card px-4 text-sm font-medium hover:bg-surface-2";
  return (
    <nav aria-label={t("people.pagination.label")} className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
      <p className="text-sm text-ink-muted">{t("people.pagination.pageOf", { page, pages })}</p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link className={linkCls} href={href(page - 1)} rel="prev">
            {t("common.previous")}
          </Link>
        ) : (
          <span className={cx(linkCls, "pointer-events-none opacity-50")} aria-disabled>
            {t("common.previous")}
          </span>
        )}
        {page < pages ? (
          <Link className={linkCls} href={href(page + 1)} rel="next">
            {t("common.next")}
          </Link>
        ) : (
          <span className={cx(linkCls, "pointer-events-none opacity-50")} aria-disabled>
            {t("common.next")}
          </span>
        )}
      </div>
    </nav>
  );
}

/** Tab strip driven by ?tab= so each tab is linkable and works without JavaScript. */
export function Tabs({ tabs, current, label }: { tabs: { key: string; label: string; href: string }[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="-mx-1 mb-5 overflow-x-auto">
      <ul className="flex min-w-max gap-1 border-b border-line px-1">
        {tabs.map((tb) => {
          const active = tb.key === current;
          return (
            <li key={tb.key}>
              <Link
                href={tb.href}
                aria-current={active ? "page" : undefined}
                className={cx("relative inline-flex min-h-11 items-center rounded-t-lg px-3 text-sm font-medium", active ? "text-brand-800" : "text-ink-muted hover:bg-surface-2 hover:text-ink")}
              >
                {tb.label}
                {active && (
                  // One marker, so it slides from the old tab to the new one.
                  <ViewTransition name={`tab ${label}`.replace(/[^\p{L}\p{N}]+/gu, "-")} share="morph" default="none">
                    <span aria-hidden className="absolute inset-x-2 -bottom-px h-[3px] rounded-full bg-brand-600" />
                  </ViewTransition>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Label a field key from an import or history entry; falls back to the raw key. */
export function fieldLabel(t: TFn, key: string): string {
  const k = `people.field.${key}`;
  const v = t(k);
  return v === k ? key : v;
}
