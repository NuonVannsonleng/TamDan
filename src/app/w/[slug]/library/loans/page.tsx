import Link from "next/link";
import { notFound } from "next/navigation";
import { BellRing, CheckCircle2, LogOut, Search } from "lucide-react";
import { ActionButton } from "@/components/form";
import { Badge, Card, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { isBorrower, listLoans } from "@/server/services/library";
import { Pagination, fieldCls, hrefWith } from "../../students/people-ui";
import { remindAction } from "../actions";
import { DueBadge, ItemLine, LibraryNotice, LibraryTabs, PillNav, first, pageParam, type SP } from "../parts";
import { FilterPick } from "../reader";

export async function generateMetadata() {
  return { title: (await getT())("library.loans.title") };
}

/** Who has what, one entry per person, the longest overdue first. */
export default async function LoansPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const base = `/w/${slug}/library/loans`;
  const f = { state: first(sp.state) === "open" ? "open" : "", q: first(sp.q).slice(0, 100), campus: first(sp.campus) };
  const [list, campuses] = await Promise.all([listLoans(ctx, { state: f.state, q: f.q, campusId: f.campus, page: pageParam(sp.page) }), listCampuses(ctx)]);
  const shownCampuses = campuses.filter((c) => inCampusScope(ctx, "library.manage", c.id));
  const filtered = !!(f.q || f.campus);

  return (
    <>
      <PageHeader title={t("library.loans.title")} description={t("library.loans.intro")} />
      <LibraryTabs slug={slug} active="loans" mine={isBorrower(ctx)} t={t} />
      <PillNav
        label={t("library.loans.show")}
        active={f.state || "overdue"}
        items={[
          { key: "overdue", href: base, label: t("library.loans.overdue") },
          { key: "open", href: `${base}?state=open`, label: t("library.loans.open") },
        ]}
      />
      <form method="get" action={base} role="search" className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        {f.state && <input type="hidden" name="state" value={f.state} />}
        <div className="min-w-0 flex-1 basis-60">
          <label htmlFor="ln-q" className="mb-1 block text-sm font-medium text-ink">
            {t("library.loans.search")}
          </label>
          <input id="ln-q" name="q" type="search" defaultValue={f.q} className={fieldCls} />
        </div>
        {shownCampuses.length > 1 && <FilterPick id="ln-campus" name="campus" label={t("label.campus")} value={f.campus} all={t("common.all")} options={shownCampuses.map((c) => [c.id, c.name])} />}
        <button type="submit" className={buttonClass("secondary")}>
          <Search aria-hidden className="h-4 w-4" />
          {t("common.search")}
        </button>
        {filtered && (
          <LinkButton href={hrefWith(base, { state: f.state })} variant="ghost">
            {t("common.clearFilters")}
          </LinkButton>
        )}
      </form>
      <Card>
        {list.rows.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title={t(filtered ? "library.loans.noMatch" : f.state ? "library.loans.none" : "library.loans.noneOverdue")}
            body={filtered ? undefined : t(f.state ? "library.loans.noneBody" : "library.loans.noneOverdueBody")}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((p) => (
              <li key={p.person_id} className="space-y-3 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="break-words font-semibold text-ink">
                      <Link href={`/w/${slug}/library/borrowers/${p.person_id}`} className="inline-flex min-h-11 items-center text-brand-800 hover:underline">
                        {p.display_name}
                      </Link>
                    </h2>
                    <p className="break-words text-sm text-ink-muted">{[p.local_name !== p.display_name && p.local_name, p.number, p.detail].filter(Boolean).join(" · ")}</p>
                    {p.left && (
                      <Badge tone="warn" icon={LogOut}>
                        {t("library.loans.left")}
                      </Badge>
                    )}
                  </div>
                  {p.days_late > 0 &&
                    !p.left &&
                    (p.reminded ? (
                      <Badge tone="ok" icon={CheckCircle2}>
                        {t("library.loans.reminded")}
                      </Badge>
                    ) : p.has_account ? (
                      <ActionButton action={remindAction} size="md" hidden={{ slug, personId: p.person_id }}>
                        <BellRing aria-hidden className="h-4 w-4" />
                        {t("library.loans.remind")}
                      </ActionButton>
                    ) : (
                      <p className="text-sm text-ink-muted">{t("library.loans.noAccount")}</p>
                    ))}
                </div>
                <ul className="space-y-2">
                  {p.loans.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-start justify-between gap-2">
                      <ItemLine title={l.title} facts={[l.code, l.campus_name]} />
                      <DueBadge dueOn={l.due_on} daysLate={l.days_late} locale={locale} t={t} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(base, { ...f, page: p > 1 ? p : "" })} />
      </Card>
    </>
  );
}
