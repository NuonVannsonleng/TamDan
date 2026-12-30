"use client";
// The blue tick. It says that TamDan checked who this institution is, and opens what was checked.
import { useState } from "react";
import { Check } from "lucide-react";
import { verifiedKind, verifiedKindKey } from "@/lib/verified";
import { useT } from "./i18n";
import type { SchoolView } from "./institution";
import { Sheet } from "./sheet";
import { buttonClass, cx } from "./ui";

const SEAL =
  "M10.50 1.79Q12.00 0.80 13.50 1.79Q15.00 2.77 16.79 2.86Q18.58 2.94 19.22 4.62Q19.85 6.30 21.25 7.42Q22.65 8.54 22.18 10.27Q21.70 12.00 22.18 13.73Q22.65 15.46 21.25 16.58Q19.85 17.70 19.22 19.38Q18.58 21.06 16.79 21.14Q15.00 21.23 13.50 22.21Q12.00 23.20 10.50 22.21Q9.00 21.23 7.21 21.14Q5.42 21.06 4.78 19.38Q4.15 17.70 2.75 16.58Q1.35 15.46 1.82 13.73Q2.30 12.00 1.82 10.27Q1.35 8.54 2.75 7.42Q4.15 6.30 4.78 4.62Q5.42 2.94 7.21 2.86Q9.00 2.77 10.50 1.79Z";

/** The mark alone. Decoration: put the words next to it or in a label. */
export function Tick({ className, drawn }: { className?: string; drawn?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={cx("shrink-0", drawn && "tick-drawn", className)}>
      <path d={SEAL} className="fill-tick" />
      <path d="M7.6 12.4l3 3 5.9-6.3" pathLength={1} fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function VerifiedButton({ school }: { school: SchoolView }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!school.verifiedOn) return null;
  const label = t(verifiedKindKey(school.type));
  return (
    <>
      {/* The mark is small; the area to press is not. */}
      <button type="button" aria-haspopup="dialog" aria-label={`${label}: ${school.name}`} title={label} onClick={() => setOpen(true)} className="relative shrink-0 rounded-full before:absolute before:-inset-3">
        <Tick className="h-[18px] w-[18px]" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} label={label} className="sm:w-96">
        <VerifiedDetails school={school} onClose={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function VerifiedDetails({ school, onClose }: { school: SchoolView; onClose: () => void }) {
  const t = useT();
  const kind = verifiedKind(school.type);
  return (
    <div className="pt-2 text-center">
      <Tick drawn className="mx-auto h-18 w-18" />
      <h2 className="mt-3 text-xl font-bold text-heading">{t(`verification.kind.${kind}`)}</h2>
      <p className="mt-1.5 break-words text-ink-muted">{t(`verification.means.${kind}`, { name: school.name })}</p>
      <ul className="mt-5 space-y-2 border-t border-line pt-4 text-left">
        {[t("verification.checkedDocument"), t("verification.checkedContact"), t("verification.checkedOn", { date: school.verifiedOn! })].map((x) => (
          <li key={x} className="flex gap-2">
            <Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-brand-700" />
            {x}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-left text-sm text-ink-muted">{t("verification.notRating")}</p>
      {school.isDemo && <p className="mt-2 text-left text-sm font-medium text-warn">{t("verification.demo")}</p>}
      <button type="button" onClick={onClose} className={buttonClass("secondary", "md", "mt-5 w-full")}>
        {t("common.close")}
      </button>
    </div>
  );
}
