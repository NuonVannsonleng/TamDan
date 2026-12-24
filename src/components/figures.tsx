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
  /** Written above the bar when the plain number isn't what people read, such as money. */
  text?: string;
  /** Under the bar, such as "Tue". */
  short: string;
  /** The whole sentence, for the tooltip and for screen readers. */
  detail: string;
  href: string;
  current?: boolean;
}

/** One number per day. Every bar is a link to that day; its value shows on hover and focus. */
export function DayBars({ days, label, sparse }: { days: DayBar[]; label: string; /** Phones name every second bar, for longer names. */ sparse?: boolean }) {
  const top = Math.max(4, ...days.map((d) => d.value));
  return (
    <ul aria-label={label} className="flex h-40 items-stretch gap-1 sm:gap-2">
      {days.map((d, i) => (
        <li key={d.key} className="min-w-0 flex-1">
          <Link href={d.href} aria-label={d.detail} className="group relative flex h-full flex-col rounded-lg px-0.5 pt-6 hover:bg-surface-2">
            <span aria-hidden className="relative flex flex-1 items-end justify-center border-b border-line">
              <span className="day-bar relative w-full max-w-7 rounded-t bg-brand-600" style={{ height: `${(d.value / top) * 100}%`, animationDelay: `${120 + i * 35}ms` }}>
                <span className={cx("absolute -inset-x-3 -top-5 text-center text-xs font-semibold tabular-nums text-ink", d.current ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>{d.text ?? d.value}</span>
              </span>
            </span>
            <span aria-hidden className={cx("pt-1.5 text-center text-xs", sparse ? "-mx-3 whitespace-nowrap" : "truncate", sparse && (days.length - 1 - i) % 2 === 1 && "max-sm:invisible", d.current ? "font-semibold text-ink" : "text-ink-muted")}>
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

export interface LinePoint {
  key: string;
  /** 0 to 100. */
  value: number;
  text: string;
  /** Under the point, such as "12 Oct". */
  short: string;
  detail: string;
}

/**
 * Percentages one after the other as a line, with the pass mark if there is one. The page must also
 * list the values: a screen reader gets only the summary in `label`.
 */
export function ScoreLine({ points, label, pass }: { points: LinePoint[]; label: string; pass?: { value: number; text: string } }) {
  const n = points.length;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const line = points.map((p, i) => `${x(i)},${100 - p.value}`).join(" ");
  return (
    <div role="img" aria-label={label} className="flex gap-2 text-xs tabular-nums text-ink-muted">
      <div aria-hidden className="relative h-36 w-9 shrink-0">
        {[100, 50, 0].map((v) => (
          <span key={v} className="absolute right-0 translate-y-1/2" style={{ bottom: `${v}%` }}>
            {v}%
          </span>
        ))}
      </div>
      <div aria-hidden className="min-w-0 flex-1">
        <div className="relative h-36">
          {[100, 50, 0].map((v) => (
            <span key={v} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${v}%` }} />
          ))}
          {pass && pass.value > 0 && pass.value < 100 && (
            <span className="absolute inset-x-0 border-t border-dashed border-ink-muted" style={{ bottom: `${pass.value}%` }} />
          )}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="line-draw absolute inset-0 h-full w-full overflow-visible">
            <polygon points={`${x(0)},100 ${line} ${x(n - 1)},100`} className="fill-brand-600/10" />
            <polyline points={line} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stroke-brand-600" />
          </svg>
          {points.map((p, i) => (
            // The area that reacts is as wide as its share of the chart, much bigger than the dot.
            <span key={p.key} className="group absolute inset-y-0 -translate-x-1/2" style={{ left: `${x(i)}%`, width: `${100 / n}%` }}>
              <span className="absolute left-1/2 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-card bg-brand-600 transition-transform group-hover:scale-150" style={{ bottom: `${p.value}%` }} />
              <span
                className={cx("absolute left-1/2 -translate-x-1/2 text-sm font-semibold text-ink transition-opacity", p.value > 85 ? "translate-y-7" : "-translate-y-2", i < n - 1 && "opacity-0 group-hover:opacity-100")}
                style={{ bottom: `${p.value}%` }}
              >
                {p.text}
              </span>
              <span className={cx("pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-44 rounded-lg bg-navy-900 px-3 py-1.5 text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 dark:bg-navy-800", i < n / 2 ? "left-0" : "right-0")}>{p.detail}</span>
            </span>
          ))}
        </div>
        <div className="mt-2 flex">
          {points.map((p, i) => (
            <span key={p.key} className={cx("flex-1 truncate text-center", (n - 1 - i) % 2 === 1 && n > 5 && "max-sm:invisible")}>
              {p.short}
            </span>
          ))}
        </div>
        {pass && (
          <p className="mt-2 flex items-center justify-end gap-2">
            <span className="w-6 border-t border-dashed border-ink-muted" />
            {pass.text}
          </p>
        )}
      </div>
    </div>
  );
}
