// Numbers and small charts (server-safe: no hooks). The movement is CSS and plays once; the real value
// is always in the page as text, also without styles, with a screen reader and on paper.
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { cx } from "./ui";

/** A whole number that counts up to its value. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  if (!Number.isInteger(value) || value < 0 || value > 999) return <span className={className}>{value.toLocaleString("en-US")}</span>;
  return (
    <span className={cx("tabular-nums", className)}>
      <span className="sr-only">{value}</span>
      <span aria-hidden className="count-up" style={{ "--n": value } as CSSProperties} />
    </span>
  );
}

const RING_TONES = { brand: "text-brand-600", ok: "text-ok", warn: "text-warn", danger: "text-danger" } as const;

/** Part of a whole as a ring. `label` says the same in words; children are drawn in the middle. */
export function Ring({ value, label, size = 128, stroke = 12, tone = "brand", children, className }: { value: number; label: string; size?: number; stroke?: number; tone?: keyof typeof RING_TONES; children?: ReactNode; className?: string }) {
  const v = Math.min(1, Math.max(0, value));
  const r = (size - stroke) / 2;
  const c = size / 2;
  return (
    <div role="img" aria-label={label} className={cx("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg aria-hidden viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} className="stroke-surface-2" />
        {v > 0 && (
          <circle cx={c} cy={c} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - v} className={cx("ring-value", RING_TONES[tone])} />
        )}
      </svg>
      <span aria-hidden className="relative text-center">
        {children}
      </span>
    </div>
  );
}

export interface DayBar {
  key: string;
  value: number;
  /** Under the bar, such as "Tue". */
  short: string;
  /** The whole sentence, for the tooltip and for screen readers. */
  detail: string;
  href: string;
  current?: boolean;
}

/** One number per day. Every bar is a link to that day; its value shows on hover and focus. */
export function DayBars({ days, label }: { days: DayBar[]; label: string }) {
  const top = Math.max(4, ...days.map((d) => d.value));
  return (
    <ul aria-label={label} className="flex h-40 items-stretch gap-1 sm:gap-2">
      {days.map((d, i) => (
        <li key={d.key} className="min-w-0 flex-1">
          <Link href={d.href} aria-label={d.detail} className="group relative flex h-full flex-col rounded-lg px-0.5 pt-6 hover:bg-surface-2">
            <span aria-hidden className="relative flex flex-1 items-end justify-center border-b border-line">
              <span className="day-bar relative w-full max-w-7 rounded-t bg-brand-600" style={{ height: `${(d.value / top) * 100}%`, animationDelay: `${120 + i * 35}ms` }}>
                <span className={cx("absolute inset-x-0 -top-5 text-center text-xs font-semibold tabular-nums text-ink", d.current ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>{d.value}</span>
              </span>
            </span>
            <span aria-hidden className={cx("truncate pt-1.5 text-center text-xs", d.current ? "font-semibold text-ink" : "text-ink-muted")}>
              {d.short}
            </span>
            <span
              aria-hidden
              className={cx(
                "pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-44 rounded-lg bg-navy-900 px-3 py-1.5 text-left text-xs text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 dark:bg-navy-800",
                i < days.length / 2 ? "left-0" : "right-0",
              )}
            >
              {d.detail}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
