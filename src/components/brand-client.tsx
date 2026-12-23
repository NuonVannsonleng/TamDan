import { useId } from "react";
import { cx } from "./ui";
import { LOGO_BLUE, LOGO_CYAN, LOGO_NAVY, MARK_D, MARK_HEIGHT, MARK_T, MARK_WIDTH, WORD_DAN, WORD_HEIGHT, WORD_TAM, WORD_WIDTH } from "@/lib/logo";

/** The TD mark alone. `light` is for navy backgrounds. */
export function LogoMark({ className, light }: { className?: string; light?: boolean }) {
  const id = useId();
  return (
    <svg aria-hidden viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`} className={cx("shrink-0", className)}>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="620" y1="0" x2="400" y2="535">
          <stop stopColor={light ? "#1596d6" : LOGO_BLUE} />
          <stop offset="1" stopColor={light ? "#2cc3e0" : LOGO_CYAN} />
        </linearGradient>
      </defs>
      <path d={MARK_T} fill={light ? "#ffffff" : LOGO_NAVY} />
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
        <path d={WORD_TAM} fill={light ? "#ffffff" : LOGO_NAVY} />
        <path d={WORD_DAN} fill={light ? "#2cc3e0" : LOGO_BLUE} />
      </svg>
      <span className="sr-only">TamDan</span>
    </span>
  );
}
