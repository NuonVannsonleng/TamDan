// How an institution is shown: its mark, its name and, when TamDan has checked it, the blue tick.
import type { ReactNode } from "react";
import { safeAccent } from "@/lib/accent";
import { intlLocale, type Locale } from "@/lib/i18n";
import { cx } from "./ui";
import { VerifiedButton } from "./verified";

export interface SchoolView {
  name: string;
  type: string;
  logoUrl: string | null;
  accent: string | null;
  isDemo: boolean;
  /** The day TamDan checked it, written out for the reader; null without a tick. */
  verifiedOn: string | null;
}

/** Everything the screen needs from an institution row. Call it on the server: many browsers can't write Khmer dates. */
export const schoolView = (i: { name: string; type: string; logo_url: string | null; accent_color: string | null; is_demo: boolean; timezone: string; verified_at: Date | null }, locale: Locale): SchoolView => ({
  name: i.name,
  type: i.type,
  logoUrl: i.logo_url,
  accent: safeAccent(i.accent_color),
  isDemo: i.is_demo,
  verifiedOn: i.verified_at && new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long", timeZone: i.timezone }).format(new Date(i.verified_at)),
});

const sizes = { sm: "h-8 w-8 rounded-md text-sm", md: "h-10 w-10 rounded-xl text-base" } as const;

export function InstitutionBadge({ name, logoUrl, accent, size = "sm" }: Pick<SchoolView, "name" | "logoUrl" | "accent"> & { size?: keyof typeof sizes }) {
  return (
    <span aria-hidden className={cx("flex shrink-0 items-center justify-center overflow-hidden bg-action font-semibold text-white", sizes[size])} style={accent ? { background: accent } : undefined}>
      {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-cover" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The mark, the name with its tick, and a line below. The tick opens what was checked. */
export function InstitutionLine({ school, children }: { school: SchoolView; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <InstitutionBadge {...school} size="md" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5">
          <span className="truncate font-semibold text-ink">{school.name}</span>
          <VerifiedButton school={school} />
        </p>
        {children && <div className="text-sm text-ink-muted">{children}</div>}
      </div>
    </div>
  );
}
