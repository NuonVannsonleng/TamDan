import { redirect } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { CheckForm } from "./check-form";

export async function generateMetadata() {
  return { title: (await getT())("certificates.check.title"), robots: { index: false, follow: false }, referrer: "no-referrer" as const };
}

/** Type the code printed on a certificate. A plain GET form, so it works without JavaScript. */
export default async function CheckCertificatePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).code;
  const code = (Array.isArray(raw) ? raw[0] : raw ?? "").replace(/[^0-9A-Za-z-]/g, "").slice(0, 80);
  if (code) redirect(`/certificate/${code}`);
  const t = await getT();
  return (
    <PublicShell>
      <h1 className="mb-2 flex items-center gap-2 text-2xl font-semibold text-navy-900">
        <BadgeCheck aria-hidden className="h-6 w-6 shrink-0 text-brand-700" />
        {t("certificates.check.title")}
      </h1>
      <p className="mb-5 text-ink-muted">{t("certificates.check.intro")}</p>
      <Card className="p-4 sm:p-5">
        <CheckForm t={t} />
      </Card>
      <p className="mt-4 text-xs text-ink-muted">{t("certificates.check.notOfficial")}</p>
    </PublicShell>
  );
}
