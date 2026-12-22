import Link from "next/link";
import { notFound } from "next/navigation";
import { Award } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listMyCertificates } from "@/server/services/certificates";
import { fmtDate } from "../../attendance/format";
import { CertificatesOff, ValidityBadge } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("certificates.mine.title") };
}

/** The signed-in learner's or employee's own certificates. */
export default async function MyCertificatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  const rows = await listMyCertificates(ctx);
  if (!rows.length && !ctx.isStudent && !ctx.isEmployee && !can(ctx, "certificates.manage")) notFound();
  return (
    <>
      <PageHeader title={t("certificates.mine.title")} description={t("certificates.mine.intro")} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={Award} title={t("certificates.mine.empty")} body={t("certificates.mine.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/w/${slug}/certificates/${c.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-ink">{c.title}</span>
                    <span className="block text-xs tabular-nums text-ink-muted">
                      {c.number} · {fmtDate(locale, c.issued_on)}
                    </span>
                  </span>
                  <ValidityBadge revoked={c.revoked} t={t} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
