import { useId } from "react";
import { cx } from "./ui";
import { MARK_D, MARK_HEIGHT, MARK_T, MARK_WIDTH, WORD_DAN, WORD_HEIGHT, WORD_TAM, WORD_WIDTH } from "@/lib/logo";

/** The TD mark alone. `light` is for navy backgrounds; otherwise it follows the theme. */
export function LogoMark({ className, light }: { className?: string; light?: boolean }) {
  const id = useId();
  return (
    <svg aria-hidden viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`} className={cx("shrink-0", className)}>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="620" y1="0" x2="400" y2="535">
          <stop style={{ stopColor: light ? "#1596d6" : "var(--logo-d)" }} />
          <stop offset="1" style={{ stopColor: light ? "#2cc3e0" : "var(--logo-d-end)" }} />
        </linearGradient>
      </defs>
      <path d={MARK_T} style={{ fill: light ? "#ffffff" : "var(--logo-t)" }} />
      <path d={MARK_D} fill={`url(#${id})`} />
    </svg>
  );
}

/** Mark and name side by side. */
export function Wordmark({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <LogoMark light={light} className="h-7 w-auto" />
      <svg aria-hidden viewBox={`0 0 ${WORD_WIDTH} ${WORD_HEIGHT}`} className="h-[15px] w-auto shrink-0">
        <path d={WORD_TAM} style={{ fill: light ? "#ffffff" : "var(--logo-t)" }} />
        <path d={WORD_DAN} style={{ fill: light ? "#2cc3e0" : "var(--logo-dan)" }} />
      </svg>
      <span className="sr-only">TamDan</span>
    </span>
  );
}
