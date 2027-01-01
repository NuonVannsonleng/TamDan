"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/components/i18n";
import { Badge, cx } from "@/components/ui";

const TABS = [
  ["/platform", "platform.institutions"],
  ["/platform/invoices", "platform.tab.invoices"],
  ["/platform/plans", "platform.tab.plans"],
  ["/platform/verification", "verification.tab"],
  ["/platform/feedback", "feedback.op.tab"],
  ["/platform/settings", "platform.tab.settings"],
  ["/platform/ready", "platform.tab.ready"],
] as const;

/** `waiting`: requests that need an answer, by tab. */
export function PlatformTabs({ waiting }: { waiting: Record<string, number> }) {
  const t = useT();
  const path = usePathname();
  const active = TABS.slice(1).find(([href]) => path.startsWith(href))?.[0] ?? "/platform";
  return (
    <nav aria-label={t("platform.title")} className="mt-2 flex flex-wrap gap-1 border-b border-line">
      {TABS.map(([href, key]) => (
        <Link
          key={href}
          href={href}
          aria-current={href === active ? "page" : undefined}
          className={cx("-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm", href === active ? "border-brand-700 font-semibold text-brand-800" : "border-transparent text-ink-muted hover:text-ink")}
        >
          {t(key)}
          {waiting[href] > 0 && <Badge tone="warn">{t("platform.custom.waiting", { n: waiting[href] })}</Badge>}
        </Link>
      ))}
    </nav>
  );
}
