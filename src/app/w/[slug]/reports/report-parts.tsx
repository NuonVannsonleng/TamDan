// Shared pieces of printable reports. The screen shows controls; print shows a clean A4 page
// (app chrome carries .no-print; controls here use print:hidden).
import type { ReactNode } from "react";
import { Download } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { PrintButton } from "./print-button";

/** Report heading block that also prints: institution, title, filters, time zone and generation time. */
export function ReportHeading({
  institution,
  title,
  facts,
  generated,
  timezone,
}: {
  institution: string;
  title: string;
  facts: [string, ReactNode][];
  generated: string;
  timezone: string;
}) {
  return (
    <header className="mb-4 border-b border-line pb-3 print:mb-3 print:border-black">
      <p className="text-sm font-medium text-ink-muted print:text-black">{institution}</p>
      <h1 id="report-title" className="mt-0.5 break-words text-xl font-semibold tracking-tight text-ink sm:text-2xl print:text-lg print:text-black">{title}</h1>
      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink print:text-xs">
        {facts.map(([k, v], i) => (
          <div key={i} className="flex min-w-0 gap-1.5">
            <dt className="text-ink-muted print:text-black">{k}:</dt>
            <dd className="break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-xs text-ink-muted print:text-black">
        {generated} · {timezone}
      </p>
    </header>
  );
}

/** Print + Export CSV. Export appears only when the role may export; the server re-checks anyway. */
export function ReportActions({ exportHref, exportLabel, canExport, exportHint, noExport }: { exportHref: string; exportLabel: string; canExport: boolean; exportHint: string; noExport: string }) {
  return (
    <div className="mb-4 print:hidden">
      <div className="flex flex-wrap gap-2">
        <PrintButton />
        {canExport && (
          // A plain link: the browser downloads the file; it carries only ids and dates.
          <a href={exportHref} className={buttonClass("primary")} download>
            <Download aria-hidden className="h-4 w-4" />
            {exportLabel}
          </a>
        )}
      </div>
      <p className="mt-1.5 text-xs text-ink-muted">{canExport ? exportHint : noExport}</p>
    </div>
  );
}

export const reportTh = "border-b border-line bg-surface px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted print:border-black print:bg-white print:px-1.5 print:py-1 print:text-[9pt] print:text-black";
export const reportTd = "border-b border-line px-3 py-2 align-top print:border-gray-400 print:px-1.5 print:py-1 print:text-[9.5pt]";
