// Start a reconciliation: choose what is compared, then tick the items on the statement.
import { ListChecks } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listCampuses } from "@/server/services/campuses";
import { PAYMENT_METHODS, paymentCurrencies, reconcileCampuses, reconciliationItems } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { Denied, FilterField, firstParam, fmtDate } from "../../payments/ui";
import { ReconcileForm } from "./client";

export async function generateMetadata() {
  return { title: (await getT())("payments.recon.new") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function NewReconciliationPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view") || !can(ctx, "payments.reconcile")) return <Denied title={t("payments.recon.new")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;

  const allowed = reconcileCampuses(ctx);
  const [all, currencies] = await Promise.all([listCampuses(ctx), paymentCurrencies(ctx)]);
  const campuses = allowed === null ? all : all.filter((c) => allowed.includes(c.id));
  const f = {
    method: firstParam(sp.method) || "cash",
    currency: firstParam(sp.currency) || ctx.institution.currency,
    campusId: firstParam(sp.campusId) || (allowed && campuses.length === 1 ? campuses[0].id : ""),
    from: firstParam(sp.from) || ctx.today,
    to: firstParam(sp.to) || ctx.today,
  };
  const chosen = firstParam(sp.method) !== "";
  let data: Awaited<ReturnType<typeof reconciliationItems>> | null = null;
  let problems: string[] = [];
  if (chosen) {
    try {
      data = await reconciliationItems(ctx, f);
    } catch (e) {
      if (!(e instanceof AppError && (e.code === "validation" || e.code === "not_found"))) throw e;
      problems = e.fields ? [...new Set(Object.values(e.fields))].map((k) => t(k)) : [t(e.messageKey)];
    }
  }

  return (
    <>
      <PageHeader title={t("payments.recon.new")} description={t("payments.recon.newIntro")} back={{ href: `/w/${slug}/finance/reconciliation`, label: t("payments.recon.title") }} />
      <Card className="mb-5">
        <CardHeader title={t("payments.recon.scope")} description={t("payments.recon.scopeHint")} />
        <form method="get" className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-5">
          <FilterField id="r-method" label={t("payments.field.method")}>
            <select id="r-method" name="method" defaultValue={f.method} className={inputClass}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`payments.method.${m}`)}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField id="r-currency" label={t("payments.recon.currency")}>
            <select id="r-currency" name="currency" defaultValue={f.currency} className={inputClass}>
              {[...new Set([...currencies, ...(/^[A-Z]{3}$/.test(f.currency) ? [f.currency] : [])])].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField id="r-campus" label={t("payments.recon.campus")}>
            <select id="r-campus" name="campusId" defaultValue={f.campusId} className={inputClass}>
              {allowed === null ? <option value="">{t("payments.recon.allCampuses")}</option> : campuses.length !== 1 && <option value="">{t("payments.recon.chooseCampus")}</option>}
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField id="r-from" label={t("payments.recon.from")}>
            <input id="r-from" name="from" type="date" required max={ctx.today} defaultValue={f.from} className={inputClass} />
          </FilterField>
          <FilterField id="r-to" label={t("payments.recon.to")}>
            <input id="r-to" name="to" type="date" required max={ctx.today} defaultValue={f.to} className={inputClass} />
          </FilterField>
          <div className="sm:col-span-2 lg:col-span-5">
            <button type="submit" className={buttonClass(data ? "secondary" : "primary")}>
              {t("payments.recon.showItems")}
            </button>
          </div>
        </form>
      </Card>

      {problems.length > 0 && (
        <Alert tone="error">
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Alert>
      )}
      {data &&
        (data.items.length === 0 ? (
          <Card>
            <EmptyState icon={ListChecks} title={t("payments.recon.nothing")} body={t("payments.recon.nothingBody", { date: fmtDate(data.scope.to, locale) })} />
          </Card>
        ) : (
          <ReconcileForm
            key={JSON.stringify(data.scope)}
            slug={slug}
            scope={{ ...data.scope, campusId: data.scope.campusId ?? "" }}
            items={data.items.map((i) => ({
              kind: i.kind,
              id: i.id,
              number: i.number,
              receiptNumber: i.receipt_number,
              amountMinor: i.amount_minor,
              dateText: fmtDate(i.date, locale),
              earlier: i.date < data.scope.from,
              reference: i.reference,
              learner: `${i.learner_name} · ${i.student_number}`,
            }))}
          />
        ))}
    </>
  );
}
