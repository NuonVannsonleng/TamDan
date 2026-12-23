import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileSignature, Plus, Search, UserRound } from "lucide-react";
import { Badge, buttonClass, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { CONTRACT_FILTERS, employeesWithoutContract, listContracts, type ContractFilter } from "@/server/services/contracts";
import { intlLocale } from "@/lib/i18n";
import { fieldCls, fmtDate, hrefWith, Pagination, Tabs } from "../students/people-ui";
import { datesText, payText, PhaseBadge } from "./parts";

export const metadata = { title: "Contracts" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function ContractsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const base = `/w/${slug}/contracts`;
  if (!moduleEnabled(ctx, "contracts")) notFound();
  if (!can(ctx, "contracts.manage")) {
    if (ctx.isEmployee) redirect(`${base}/mine`);
    notFound();
  }
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const person = /^[0-9a-f-]{36}$/i.test(first(sp.person)) ? first(sp.person) : "";
  const missing = first(sp.show) === "missing";
  const asked = first(sp.show) as ContractFilter;
  const filter: ContractFilter = CONTRACT_FILTERS.includes(asked) ? asked : person ? "all" : "current";
  const q = first(sp.q).slice(0, 100);
  const page = Math.max(1, Number.parseInt(first(sp.page) || "1", 10) || 1);
  const [list, without] = await Promise.all([missing ? null : listContracts(ctx, { filter, q, personId: person || undefined, page }), employeesWithoutContract(ctx)]);
  const tabs = [
    ...CONTRACT_FILTERS.map((k) => ({ key: k as string, label: t(`workforce.contracts.filter.${k}`), href: hrefWith(base, { show: k, person }) })),
    { key: "missing", label: `${t("workforce.contracts.filter.missing")} (${without.length})`, href: hrefWith(base, { show: "missing" }) },
  ];

  return (
    <>
      <PageHeader
        title={t("workforce.contracts.title")}
        description={t("workforce.contracts.intro")}
        actions={
          <>
            <LinkButton href={hrefWith(`${base}/new`, { person })}>
              <Plus aria-hidden className="h-4 w-4" />
              {t("workforce.contracts.new")}
            </LinkButton>
            {ctx.isEmployee && (
              <LinkButton href={`${base}/mine`} variant="ghost">
                <UserRound aria-hidden className="h-4 w-4" />
                {t("workforce.contracts.mine")}
              </LinkButton>
            )}
          </>
        }
      />
      <Tabs tabs={tabs} current={missing ? "missing" : filter} label={t("workforce.contracts.filters")} />
      {list ? (
        <>
          {person ? (
            <p className="mb-4 text-sm">
              {t("workforce.contracts.onePerson")}{" "}
              <Link href={base} className="font-medium text-brand-700 hover:underline">
                {t("workforce.contracts.showEveryone")}
              </Link>
            </p>
          ) : (
            <form method="get" action={base} role="search" className="mb-4 flex gap-2">
              <input type="hidden" name="show" value={filter} />
              <label className="block flex-1">
                <span className="sr-only">{t("workforce.contracts.searchLabel")}</span>
                <input name="q" type="search" defaultValue={q} placeholder={t("workforce.contracts.searchPlaceholder")} className={fieldCls} />
              </label>
              <button type="submit" className={buttonClass("secondary")}>
                <Search aria-hidden className="h-4 w-4" />
                {t("common.search")}
              </button>
            </form>
          )}
          <Card>
            {list.rows.length === 0 ? (
              <EmptyState icon={FileSignature} title={t("workforce.contracts.empty")} body={t("workforce.contracts.emptyBody")} />
            ) : (
              <>
                <ul className="divide-y divide-line">
                  {list.rows.map((c) => (
                    <li key={c.id}>
                      <Link href={`${base}/${c.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-surface-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
                        <span className="min-w-0">
                          <span className="block break-words font-medium text-brand-800">{c.display_name}</span>
                          <span className="block break-words text-sm text-ink-muted">
                            {c.reference} · {c.job_title}
                          </span>
                          <span className="block text-sm">{datesText(t, c, locale)}</span>
                        </span>
                        <span className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                          <span className="text-sm font-medium tabular-nums">{payText(t, c)}</span>
                          <PhaseBadge phase={c.phase} t={t} />
                          {c.next_status === "signed" && <Badge>{t("workforce.contracts.replacedBy", { reference: c.next_reference })}</Badge>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(base, { show: filter, person, q, page: p > 1 ? p : "" })} />
              </>
            )}
          </Card>
        </>
      ) : (
        <Card>
          <CardHeader title={t("workforce.contracts.missingTitle")} description={t("workforce.contracts.missingBody")} />
          {without.length === 0 ? (
            <EmptyState icon={FileSignature} title={t("workforce.contracts.noneMissing")} />
          ) : (
            <ul className="divide-y divide-line">
              {without.map((e) => (
                <li key={e.person_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{e.display_name}</p>
                    <p className="text-sm text-ink-muted">
                      {e.employee_number} · {e.job_title}
                    </p>
                    {e.next_start && <p className="text-sm">{t("workforce.contracts.startsOn", { date: fmtDate(e.next_start, locale) })}</p>}
                  </div>
                  {e.draft_id ? (
                    <LinkButton href={`${base}/${e.draft_id}`} variant="secondary" size="sm" className="min-h-10">
                      {t("workforce.contracts.openDraft")}
                    </LinkButton>
                  ) : e.person_id === ctx.personId ? (
                    <p className="text-sm text-ink-muted">{t("workforce.contracts.ownNote")}</p>
                  ) : (
                    <LinkButton href={hrefWith(`${base}/new`, { person: e.person_id })} variant="secondary" size="sm" className="min-h-10">
                      {t("workforce.contracts.new")}
                    </LinkButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
