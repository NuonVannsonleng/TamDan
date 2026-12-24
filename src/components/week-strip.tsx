// The seven days of a week as one row, with arrows to the weeks around it. Every day is a link, so it
// also works before the page is ready. A dot under a day means it has classes.
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cx } from "./ui";

export interface StripDay {
  date: string;
  /** "Mon" */
  short: string;
  /** The whole date, for screen readers and the title above the list. */
  full: string;
  href: string;
  busy?: boolean;
}

export function WeekStrip({ days, selected, today, label, prev, next, onPick }: { days: StripDay[]; selected: string; today: string; label: string; prev: { href: string; label: string }; next: { href: string; label: string }; onPick?: (index: number) => void }) {
  const arrow = "flex h-11 w-8 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-2 hover:text-ink sm:w-11";
  return (
    <nav aria-label={label} className="flex items-center rounded-2xl border border-line bg-card px-1 py-1.5 card-shadow">
      <Link href={prev.href} aria-label={prev.label} className={arrow}>
        <ChevronLeft aria-hidden className="h-5 w-5" />
      </Link>
      <ul className="grid min-w-0 flex-1 grid-cols-7">
        {days.map((d, i) => {
          const on = d.date === selected;
          return (
            <li key={d.date} className="flex justify-center">
              <Link
                href={d.href}
                aria-label={d.full}
                aria-current={on ? "date" : undefined}
                onClick={
                  onPick
                    ? (e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                        e.preventDefault();
                        onPick(i);
                      }
                    : undefined
                }
                className={cx("flex min-h-14 w-full max-w-14 flex-col items-center justify-center gap-0.5 rounded-xl", on ? "bg-action text-white" : "text-ink hover:bg-surface-2")}
              >
                <span className={cx("max-w-full truncate text-xs leading-tight", !on && "text-ink-muted")}>{d.short}</span>
                <span className={cx("text-base font-semibold leading-tight tabular-nums", !on && d.date === today && "text-brand-700")}>{Number(d.date.slice(8))}</span>
                <span className={cx("h-1.5 w-1.5 rounded-full", d.busy ? (on ? "bg-white" : "bg-brand-600") : "bg-transparent")} />
              </Link>
            </li>
          );
        })}
      </ul>
      <Link href={next.href} aria-label={next.label} className={arrow}>
        <ChevronRight aria-hidden className="h-5 w-5" />
      </Link>
    </nav>
  );
}
