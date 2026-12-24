import { Check } from "lucide-react";
import { cx } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

/** Where someone is while paying: choose the amount, scan, done. */
export function PaySteps({ at, t }: { at: 1 | 2 | 3; t: TFn }) {
  return (
    <ol aria-label={t("khqr.steps.label")} className="mb-5 flex items-start">
      {(["amount", "scan", "done"] as const).map((k, i) => {
        const n = i + 1;
        const past = n < at || at === 3;
        return (
          <li key={k} aria-current={n === at ? "step" : undefined} className="relative flex flex-1 flex-col items-center gap-1.5 text-center text-xs font-medium">
            {i > 0 && <span aria-hidden className={cx("absolute right-1/2 top-4 mr-5 h-0.5 w-[calc(100%-2.5rem)] rounded-full", n <= at ? "bg-brand-600" : "bg-line")} />}
            <span aria-hidden className={cx("flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums", n <= at ? "bg-action text-white" : "bg-surface-2 text-ink-muted")}>{past ? <Check className="h-4 w-4" /> : n}</span>
            <span className={n === at ? "text-ink" : "text-ink-muted"}>{t(`khqr.steps.${k}`)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A tick that is drawn when a payment has arrived. */
export function PaidMark() {
  return (
    <svg aria-hidden viewBox="0 0 80 80" fill="none" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" className="paid-mark mx-auto h-24 w-24 -rotate-90 stroke-ok">
      <circle cx="40" cy="40" r="36" pathLength={1} className="fill-ok-50" />
      <path d="M27 41l9 9 17-19" pathLength={1} transform="rotate(90 40 40)" />
    </svg>
  );
}
