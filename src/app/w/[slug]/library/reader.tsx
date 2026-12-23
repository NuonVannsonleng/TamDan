// What a learner or employee sees: the catalogue with counts, their own loans, holds and history.
import { BookMarked, BookOpen, CheckCircle2, Clock, Search } from "lucide-react";
import { ActionButton } from "@/components/form";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, buttonClass } from "@/components/ui";
import type { WorkspaceCtx } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { myLibrary, searchCatalogue } from "@/server/services/library";
import type { Locale, TFn } from "@/lib/i18n";
import { fmtDate } from "../attendance/format";
import { Pagination, fieldCls, hrefWith } from "../students/people-ui";
import { cancelHoldAction, placeHoldAction } from "./actions";
import { LoanButtons } from "./loan-buttons";
import { DueBadge, ItemLine, LoanHistory, first, pageParam } from "./parts";

export async function Reader({ ctx, base, sp, locale, t }: { ctx: WorkspaceCtx; base: string; sp: Awaited<import("./parts").SP>; locale: Locale; t: TFn }) {
  const slug = ctx.institution.slug;
  const f = { q: first(sp.q).slice(0, 100), campus: first(sp.campus), category: first(sp.category), free: first(sp.free) === "1" ? "1" : "" };
  const [mine, found, campuses] = await Promise.all([
    myLibrary(ctx),
    searchCatalogue(ctx, { q: f.q, campusId: f.campus, category: f.category, availability: f.free ? "available" : undefined, page: pageParam(sp.page) }),
    listCampuses(ctx),
  ]);
  const filtered = !!(f.q || f.campus || f.category || f.free);

  return (
    <div className="space-y-5">
      {mine.loans.some((l) => l.days_late > 0) && <Alert tone="warning">{t("library.mine.lateNote")}</Alert>}
      <Card>
        <CardHeader title={t("library.mine.loans")} />
        {mine.loans.length === 0 ? (
          <EmptyState icon={BookOpen} title={t("library.mine.noLoans")} body={t("library.mine.noLoansBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {mine.loans.map((l) => (
              <li key={l.id} className="space-y-2 px-4 py-3 sm:px-5">
                <ItemLine title={l.title} author={l.author} facts={[l.code, l.campus_name, l.days_late > 0 && t("library.loan.due", { date: fmtDate(locale, l.due_on) })]} />
                <DueBadge dueOn={l.due_on} daysLate={l.days_late} locale={locale} t={t} />
                <LoanButtons slug={slug} loan={l} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {mine.holds.length > 0 && (
        <Card>
          <CardHeader title={t("library.mine.holds")} />
          <ul className="divide-y divide-line">
            {mine.holds.map((h) => (
              <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 space-y-2">
                  <ItemLine title={h.title} author={h.author} />
                  <Badge tone={h.status === "ready" ? "ok" : "neutral"} icon={h.status === "ready" ? CheckCircle2 : Clock}>
                    {t(`library.hold.${h.status}`)}
                  </Badge>
                  <p className="text-sm text-ink-muted">
                    {h.status === "ready" ? t("library.hold.collect", { campus: h.campus_name, date: fmtDate(locale, h.ready_until!) }) : t("library.hold.ahead", { n: h.ahead })}
                  </p>
                </div>
                <ActionButton action={cancelHoldAction} size="md" confirm={t("library.hold.cancelConfirm")} hidden={{ slug, holdId: h.id }}>
                  {t("library.hold.cancel")}
                </ActionButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader title={t("library.search.title")} />
        <form method="get" action={base} role="search" className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4">
            <label htmlFor="lib-q" className="mb-1 block text-sm font-medium text-ink">
              {t("library.search.readerLabel")}
            </label>
            <input id="lib-q" name="q" type="search" defaultValue={f.q} className={fieldCls} />
          </div>
          {campuses.length > 1 && <FilterPick id="lib-campus" name="campus" label={t("label.campus")} value={f.campus} all={t("common.all")} options={campuses.map((c) => [c.id, c.name])} />}
          {found.categories.length > 0 && (
            <FilterPick id="lib-cat" name="category" label={t("library.field.category")} value={f.category} all={t("common.all")} options={found.categories.map((c) => [c, c])} />
          )}
          <FilterPick id="lib-free" name="free" label={t("library.search.availability")} value={f.free} all={t("common.all")} options={[["1", t("library.search.available")]]} />
          <div className="flex flex-wrap items-end gap-2">
            <button type="submit" className={buttonClass("primary")}>
              <Search aria-hidden className="h-4 w-4" />
              {t("common.search")}
            </button>
            {filtered && (
              <LinkButton href={base} variant="ghost">
                {t("common.clearFilters")}
              </LinkButton>
            )}
          </div>
        </form>
        {found.rows.length === 0 ? (
          <EmptyState icon={Search} title={t(filtered ? "library.search.noMatch" : "library.search.emptyReader")} body={t(filtered ? "library.search.noMatchBody" : "library.search.emptyReaderBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {found.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 basis-60 space-y-2">
                  <ItemLine title={r.title} author={r.author} facts={[r.category, r.language, r.published_year ? String(r.published_year) : null, r.isbn]} />
                  {r.description && <p className="line-clamp-2 text-sm text-ink-muted">{r.description}</p>}
                  <Badge tone={r.available > 0 ? "ok" : "warn"} icon={r.available > 0 ? CheckCircle2 : Clock}>
                    {t("library.search.availableOf", { n: r.available, total: r.copies })}
                  </Badge>
                </div>
                {r.mine ? (
                  <Badge tone="brand" icon={BookMarked}>
                    {t(r.mine === "loan" ? "library.search.youHaveIt" : "library.search.youAsked")}
                  </Badge>
                ) : (
                  // With a campus filter the count is for that campus only; the server checks them all.
                  r.available === 0 && (
                    <ActionButton action={placeHoldAction} size="md" hidden={{ slug, titleId: r.id }}>
                      {t("library.hold.place")}
                    </ActionButton>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
        <Pagination page={found.page} pageSize={found.pageSize} total={found.total} t={t} href={(p) => hrefWith(base, { ...f, page: p > 1 ? p : "" })} />
      </Card>

      <Card>
        <CardHeader title={t("library.history.title")} description={t("library.history.private")} />
        <LoanHistory loans={mine.history} locale={locale} t={t} />
      </Card>
    </div>
  );
}

/** A labelled select for plain GET filter forms. */
export function FilterPick({ id, name, label, value, all, options }: { id: string; name: string; label: string; value: string; all: string; options: [string, string][] }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={fieldCls}>
        <option value="">{all}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}
