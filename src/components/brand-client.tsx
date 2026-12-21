import { cx } from "./ui";

/** Compact TamDan wordmark. */
export function Wordmark({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg aria-hidden viewBox="0 0 32 32" className="h-7 w-7 shrink-0">
        <rect width="32" height="32" rx="8" fill={light ? "#ffffff" : "#0f2740"} />
        <path d="M9 10h14v3.2h-5.4V23h-3.2v-9.8H9z" fill={light ? "#0f2740" : "#ffffff"} />
        <circle cx="23" cy="21.5" r="2.5" fill="#14b8a6" />
      </svg>
      <span className={cx("text-lg", light ? "text-white" : "text-navy-900")}>TamDan</span>
    </span>
  );
}

