// Shared pieces of the certificate pages. Server-safe: no hooks.
import Link from "next/link";
import { Ban, CheckCircle2, ShieldAlert } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, cx } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export type SP = Promise<Record<string, string | string[] | undefined>>;

export function ValidityBadge({ revoked, t }: { revoked: boolean; t: TFn }) {
  return revoked ? (
    <Badge tone="danger" icon={Ban}>
      {t("certificates.state.revoked")}
    </Badge>
  ) : (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("certificates.state.valid")}
    </Badge>
  );
}

export function CertificatesOff({ t }: { t: TFn }) {
  return (
    <>
      <PageHeader title={t("certificates.title")} />
      <Card>
        <EmptyState icon={ShieldAlert} title={t("certificates.off.title")} body={t("certificates.off.body")} />
      </Card>
    </>
  );
}

export function CertificateTabs({ slug, active, t }: { slug: string; active: "issued" | "templates"; t: TFn }) {
  const tabs = [
    ["issued", `/w/${slug}/certificates`],
    ["templates", `/w/${slug}/certificates/templates`],
  ] as const;
  return (
    <nav aria-label={t("certificates.title")} className="mb-4 flex flex-wrap gap-2">
      {tabs.map(([k, href]) => (
        <Link
          key={k}
          href={href}
          aria-current={active === k ? "page" : undefined}
          className={cx(
            "inline-flex min-h-11 items-center rounded-lg border px-4 text-sm",
            active === k ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
          )}
        >
          {t(`certificates.tabs.${k}`)}
        </Link>
      ))}
    </nav>
  );
}
