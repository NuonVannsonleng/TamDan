// Presentational building blocks (server-safe: no hooks). Statuses always pair text with an icon.
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle, type LucideIcon } from "lucide-react";
import { EmptyArt } from "./art";
import { classMark, hueOf, initials } from "@/lib/hues";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-xl font-medium active:not-disabled:scale-[0.97] disabled:opacity-60 disabled:cursor-not-allowed min-h-11 select-none";
const btnVariants = {
  primary: "bg-action text-white shadow-sm hover:bg-action-hover hover:shadow-md active:shadow-sm",
  secondary: "bg-card text-ink border border-line hover:bg-surface-2",
  ghost: "text-ink hover:bg-surface-2",
  danger: "bg-danger-solid text-white hover:brightness-95",
  navy: "bg-navy-900 text-white hover:bg-navy-800 dark:bg-navy-700 dark:hover:bg-navy-800",
  /* The logo's cyan. Only for the invitation to join, next to a primary button. */
  accent: "bg-cyan font-semibold text-navy-900 shadow-sm hover:brightness-105 hover:shadow-md active:shadow-sm",
} as const;
const btnSizes = { sm: "px-3 text-sm min-h-9", md: "px-4 text-sm", lg: "px-5 text-base" } as const;

export type ButtonVariant = keyof typeof btnVariants;

export function buttonClass(variant: ButtonVariant = "primary", size: keyof typeof btnSizes = "md", extra?: string) {
  return cx(btnBase, btnVariants[variant], btnSizes[size], extra);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...p
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: keyof typeof btnSizes }) {
  return <button type="button" {...p} className={buttonClass(variant, size, className)} />;
}

export function LinkButton({
  variant = "primary",
  size = "md",
  className,
  ...p
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: keyof typeof btnSizes }) {
  return <Link {...p} className={buttonClass(variant, size, className)} />;
}

export function Card({ className, ...p }: ComponentProps<"section">) {
  return <section {...p} className={cx("rounded-2xl border border-line bg-card card-shadow", className)} />;
}

export function CardHeader({ title, description, actions, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <h2 id={id} className="text-base font-semibold text-ink">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="-my-1 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const avatarSizes = { sm: "h-8 w-8 text-xs", md: "h-10 w-10 text-sm", lg: "h-16 w-16 text-2xl", xl: "h-24 w-24 text-4xl" } as const;

/** A person's initials on their own colour. Decoration: the name always stands next to it. */
export function Avatar({ name, size = "md", className }: { name: string; size?: keyof typeof avatarSizes; className?: string }) {
  return (
    <span aria-hidden data-hue={hueOf(name)} className={cx("avatar no-print inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none text-white", avatarSizes[size], className)}>
      {initials(name)}
    </span>
  );
}

/** The square mark of a class, such as 7A. Its colour is the same in lists and in the timetable. */
export function ClassTile({ name, size = "md", className }: { name: string; size?: keyof typeof avatarSizes; className?: string }) {
  return (
    <span aria-hidden data-hue={hueOf(name)} className={cx("no-print inline-flex shrink-0 select-none items-center justify-center rounded-xl bg-hue-50 font-bold leading-none text-hue-ink", avatarSizes[size], className)}>
      {classMark(name)}
    </span>
  );
}

/** A class name on the class's own colour, for lists where a tile is too much. */
export function ClassChip({ name }: { name: string }) {
  return (
    <span data-hue={hueOf(name)} className="inline-block max-w-full truncate rounded-md bg-hue-50 px-1.5 py-0.5 align-bottom text-xs font-medium text-hue-ink">
      {name}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  back,
  lead,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  /** An Avatar or ClassTile in front of the title. */
  lead?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="-mt-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
            ← {back.label}
          </Link>
        )}
        <div className="flex items-center gap-4">
          {lead}
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-heading sm:text-[1.75rem] sm:leading-9">{title}</h1>
            {description && <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>}
          </div>
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  actions,
  as: Title = "p",
}: {
  /** "h1" when this is the whole page. */
  as?: "p" | "h1";
  icon?: LucideIcon;
  title: ReactNode;
  body?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      {Icon && <EmptyArt icon={Icon} className="mb-4" />}
      <Title className="text-balance text-base font-semibold text-heading">{title}</Title>
      {body && <p className="mt-1 max-w-md text-sm text-ink-muted">{body}</p>}
      {actions && <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

const alertStyles = {
  info: { cls: "bg-info-50 border-navy-100 text-heading", Icon: Info },
  success: { cls: "bg-ok-50 border-ok/20 text-ok", Icon: CheckCircle2 },
  warning: { cls: "bg-warn-50 border-warn/20 text-warn", Icon: AlertTriangle },
  error: { cls: "bg-danger-50 border-danger/20 text-danger", Icon: XCircle },
} as const;

export function Alert({
  tone = "info",
  title,
  children,
  className,
  role,
}: {
  tone?: keyof typeof alertStyles;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  role?: "alert" | "status";
}) {
  const { cls, Icon } = alertStyles[tone];
  return (
    <div role={role ?? (tone === "error" ? "alert" : "status")} className={cx("flex animate-reveal gap-3 rounded-lg border px-4 py-3 text-sm", cls, className)}>
      <Icon aria-hidden className={cx("mt-0.5 h-4 w-4 shrink-0", tone === "success" && "animate-pop")} />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "mt-0.5" : ""}>{children}</div>}
      </div>
    </div>
  );
}

const badgeTones = {
  neutral: "bg-surface-2 text-ink-muted border-line",
  brand: "bg-brand-50 text-brand-800 border-brand-100",
  navy: "bg-navy-50 text-heading border-navy-100",
  ok: "bg-ok-50 text-ok border-ok/20",
  warn: "bg-warn-50 text-warn border-warn/20",
  danger: "bg-danger-50 text-danger border-danger/20",
} as const;
export type BadgeTone = keyof typeof badgeTones;

export function Badge({ tone = "neutral", icon: Icon, children }: { tone?: BadgeTone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", badgeTones[tone])}>
      {Icon && <Icon aria-hidden className="h-3.5 w-3.5" />}
      {children}
    </span>
  );
}

export function Table({ children, caption }: { children: ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-surface">
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}
export const Th = ({ className, ...p }: ComponentProps<"th">) => (
  <th scope="col" {...p} className={cx("border-b border-line px-4 py-3 text-xs font-semibold text-ink-muted", className)} />
);
export const Td = ({ className, ...p }: ComponentProps<"td">) => <td {...p} className={cx("border-b border-line px-4 py-3 align-top", className)} />;

export function Stat({ label, value, href, hint, tone }: { label: ReactNode; value: ReactNode; href?: string; hint?: ReactNode; tone?: "warn" | "ok" }) {
  const inner = (
    <>
      <p className="text-sm text-ink-muted">{label}</p>
      <p className={cx("mt-1 text-2xl font-semibold tabular-nums", tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
    </>
  );
  const cls = "block rounded-2xl border border-line bg-card card-shadow p-4";
  return href ? (
    <Link href={href} className={cx(cls, "hover:-translate-y-0.5 hover:border-brand-600 hover:shadow-md active:translate-y-0")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function DefList({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs font-medium text-ink-muted">{k}</dt>
          <dd className="mt-0.5 break-words text-sm text-ink">{v || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
