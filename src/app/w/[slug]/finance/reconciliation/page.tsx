// Closed reconciliations, newest first. Closed ones can't be edited.
import Link from "next/link";
import { CheckCircle2, Plus, Scale, TriangleAlert } from "lucide-react";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listReconciliations } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { Denied, Money, Pager, firstParam, fmtDate, fmtDateTime } from "../payments/ui";

export async function generateMetadata() {
  return { title: (await getT())("payments.recon.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function ReconciliationPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view") || !can(ctx, "payments.reconcile")) return <Denied title={t("payments.recon.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;

  const base = `/w/${slug}/finance/reconciliation`;
  const page = Math.max(Number.parseInt(firstParam(sp.page), 10) || 1, 1);
  const { rows, hasMore } = await listReconciliations(ctx, page);
  const start = (
    <LinkButton href={`${base}/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("payments.recon.new")}
    </LinkButton>
  );
  const difference = (r: (typeof rows)[number]) =>
    r.difference_minor === 0 ? (
      <Badge tone="ok" icon={CheckCircle2}>
        {t("payments.recon.matches")}
      </Badge>
    ) : (
      <Badge tone="warn" icon={TriangleAlert}>
        {t("payments.recon.difference")} <Money minor={r.difference_minor} currency={r.currency} />
      </Badge>
    );

  return (
    <>
      <PageHeader title={t("payments.recon.title")} description={t("payments.recon.intro")} back={{ href: `/w/${slug}/finance/payments`, label: t("payments.list.title") }} actions={start} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={Scale} title={t("payments.recon.empty")} body={t("payments.recon.emptyBody")} actions={start} />
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/${r.id}`} className="block space-y-1 px-4 py-3 hover:bg-surface-2">
                    <span className="flex flex-wrap items-start justify-between gap-2">
                      <span className="font-medium text-brand-800">{r.number}</span>
                      {difference(r)}
                    </span>
                    <span className="block text-sm">
                      {t(`payments.method.${r.method}`)} · <Money minor={r.counted_minor} currency={r.currency} />
                    </span>
                    <span className="block text-xs text-ink-muted">
                      {fmtDate(r.period_from, locale)} – {fmtDate(r.period_to, locale)} · {r.campus_name ?? t("payments.recon.allCampuses")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table caption={t("payments.recon.title")}>
                <thead>
                  <tr>
                    <Th>{t("payments.recon.number")}</Th>
                    <Th>{t("payments.recon.period")}</Th>
                    <Th>{t("payments.field.method")}</Th>
                    <Th className="text-right">{t("payments.recon.expected")}</Th>
                    <Th className="text-right">{t("payments.recon.counted")}</Th>
                    <Th>{t("payments.recon.result")}</Th>
                    <Th>{t("payments.recon.closed")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <Td>
                        <Link href={`${base}/${r.id}`} className="font-medium text-brand-800 hover:underline">
                          {r.number}
                        </Link>
                        <p className="text-xs text-ink-muted">{r.campus_name ?? t("payments.recon.allCampuses")}</p>
                      </Td>
                      <Td>
                        {fmtDate(r.period_from, locale)} – {fmtDate(r.period_to, locale)}
                      </Td>
                      <Td>{t(`payments.method.${r.method}`)}</Td>
                      <Td className="text-right">
                        <Money minor={r.expected_minor} currency={r.currency} />
                      </Td>
                      <Td className="text-right">
                        <Money minor={r.counted_minor} currency={r.currency} />
                      </Td>
                      <Td>{difference(r)}</Td>
                      <Td>
                        {r.closed_by_name}
                        <p className="text-xs text-ink-muted">{fmtDateTime(r.closed_at, locale, ctx.institution.timezone)}</p>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <Pager page={page} hasMore={hasMore} href={(p) => `${base}?page=${p}`} t={t} />
          </>
        )}
      </Card>
    </>
  );
}
