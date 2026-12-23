import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSignature } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { myContracts } from "@/server/services/contracts";
import { intlLocale } from "@/lib/i18n";
import { datesText, payText, PhaseBadge } from "../parts";

export const metadata = { title: "My contract" };

export default async function MyContractPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "contracts") || !ctx.isEmployee) notFound();
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const rows = await myContracts(ctx);
  return (
    <>
      <PageHeader title={t("workforce.contracts.mine")} description={t("workforce.contracts.mineIntro")} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={FileSignature} title={t("workforce.contracts.mineEmpty")} body={t("workforce.contracts.mineEmptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/w/${slug}/contracts/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-brand-800">
                      {c.reference} · {c.job_title}
                    </span>
                    <span className="block text-sm">{datesText(t, c, locale)}</span>
                    <span className="block text-sm tabular-nums">{payText(t, c)}</span>
                  </span>
                  <PhaseBadge phase={c.phase} t={t} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
