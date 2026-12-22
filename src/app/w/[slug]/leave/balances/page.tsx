import { notFound } from "next/navigation";
import { UsersRound } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { ActionForm, SubmitButton, TextField, inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listBalances } from "@/server/services/leave";
import { firstParam } from "../../classes/labels";
import { BalanceItem, LeaveModuleOff, LeaveTabs, YearNav } from "../parts";
import { setAllowanceAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getT())("leave.balancesPage.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function LeaveBalancesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}/leave/balances`;
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.balancesPage.title")} t={t} />;
  if (!can(ctx, "leave.manage")) notFound();
  const q = firstParam(sp.q) ?? "";
  const view = await listBalances(ctx, { year: Number(firstParam(sp.year)) || undefined, q, page: Number(firstParam(sp.page)) || 1 });
  const href = (year: number, page = 1) => `${base}?${new URLSearchParams({ year: String(year), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`;
  const pages = Math.ceil(view.total / view.pageSize);

  return (
    <>
      <PageHeader title={t("leave.balancesPage.title")} description={t("leave.balancesPage.intro")} />
      <LeaveTabs ctx={ctx} active="balances" t={t} />
      <YearNav year={view.year} hrefFor={(y) => href(y)} locale={locale} t={t} />
      <form method="get" action={base} className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="year" value={view.year.year} />
        <div className="min-w-0 flex-1 sm:max-w-xs">
          <label htmlFor="lb-q" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.balancesPage.search")}
          </label>
          <input id="lb-q" type="search" name="q" defaultValue={q} className={inputClass} />
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.search")}
        </button>
      </form>

      {view.rows.length === 0 ? (
        <Card>
          <EmptyState icon={UsersRound} title={t("leave.balancesPage.empty")} />
        </Card>
      ) : (
        <ul className="space-y-3">
          {view.rows.map((p) => (
            <li key={p.person_id}>
              <Card>
                <div className="border-b border-line px-4 py-3 sm:px-5">
                  <h2 className="text-base font-semibold break-words text-ink">
                    {p.name} <span className="text-sm font-normal text-ink-muted">{p.employee_number}</span>
                  </h2>
                </div>
                {p.balances.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-ink-muted sm:px-5">{t("leave.settings.empty")}</p>
                ) : (
                  <ul className="divide-y divide-line px-4 sm:px-5">
                    {p.balances.map((b) => (
                      <li key={b.type_id} className="py-3">
                        <BalanceItem b={b} t={t} />
                      </li>
                    ))}
                  </ul>
                )}
                {p.balances.length > 0 &&
                  (p.is_self ? (
                    <p className="border-t border-line px-4 py-3 text-sm text-ink-muted sm:px-5">{t("leave.balancesPage.own")}</p>
                  ) : (
                    <details className="border-t border-line px-4 py-3 sm:px-5">
                      <summary className={buttonClass("secondary", "sm", "min-h-10 cursor-pointer")}>{t("leave.balancesPage.set")}</summary>
                      <ul className="mt-3 space-y-4">
                        {p.balances
                          .filter((b) => !b.archived)
                          .map((b) => (
                            <li key={b.type_id}>
                              <ActionForm action={setAllowanceAction} successMessage={t("common.saved")} className="max-w-md">
                                <input type="hidden" name="slug" value={slug} />
                                <input type="hidden" name="personId" value={p.person_id} />
                                <input type="hidden" name="leaveTypeId" value={b.type_id} />
                                <input type="hidden" name="leaveYear" value={view.year.year} />
                                <TextField
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  max={366}
                                  step={0.5}
                                  name="days"
                                  label={t("leave.balancesPage.field", { type: b.type_name })}
                                  hint={t("leave.balancesPage.fieldHint")}
                                  defaultValue={b.personal ? (b.allowance ?? "") : ""}
                                />
                                <SubmitButton variant="secondary" size="sm" className="mt-2 min-h-10">
                                  {t("common.save")}
                                </SubmitButton>
                              </ActionForm>
                            </li>
                          ))}
                      </ul>
                    </details>
                  ))}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav className="mt-3 flex items-center justify-between gap-2 text-sm" aria-label={t("common.page", { page: view.page })}>
          {view.page > 1 ? (
            <LinkButton href={href(view.year.year, view.page - 1)} variant="secondary" size="sm" className="min-h-10">
              {t("common.previous")}
            </LinkButton>
          ) : (
            <span />
          )}
          <span className="text-ink-muted">
            {view.page} / {pages}
          </span>
          {view.page < pages ? (
            <LinkButton href={href(view.year.year, view.page + 1)} variant="secondary" size="sm" className="min-h-10">
              {t("common.next")}
            </LinkButton>
          ) : (
            <span />
          )}
        </nav>
      )}
    </>
  );
}
