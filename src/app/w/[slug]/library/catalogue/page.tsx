import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Clock, LibraryBig, Plus, Search } from "lucide-react";
import { Badge, Card, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { AVAILABILITY, isBorrower, listTitles } from "@/server/services/library";
import { Pagination, fieldCls, hrefWith } from "../../students/people-ui";
import { CopyBadge, ItemLine, LibraryNotice, LibraryTabs, first, pageParam, type SP } from "../parts";
import { FilterPick } from "../reader";

export async function generateMetadata() {
  return { title: (await getT())("library.catalogue.title") };
}

export default async function CataloguePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const base = `/w/${slug}/library/catalogue`;
  const f = {
    q: first(sp.q).slice(0, 100),
    campus: first(sp.campus),
    category: first(sp.category),
    availability: AVAILABILITY.find((a) => a === first(sp.availability)) ?? "",
    archived: first(sp.archived) === "1" ? "1" : "",
  };
  const [list, campuses] = await Promise.all([
    listTitles(ctx, { q: f.q, campusId: f.campus, category: f.category, availability: f.availability, archived: !!f.archived, page: pageParam(sp.page) }),
    listCampuses(ctx),
  ]);
  const shownCampuses = campuses.filter((c) => inCampusScope(ctx, "library.manage", c.id));
  const filtered = Object.values(f).some(Boolean);
  const add = (
    <LinkButton href={`${base}/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("library.catalogue.add")}
    </LinkButton>
  );

  return (
    <>
      <PageHeader title={t("library.catalogue.title")} description={t("library.catalogue.intro")} actions={add} />
      <LibraryTabs slug={slug} active="catalogue" mine={isBorrower(ctx)} t={t} />
      <form method="get" action={base} role="search" className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4">
          <label htmlFor="ct-q" className="mb-1 block text-sm font-medium text-ink">
            {t("library.search.staffLabel")}
          </label>
          <input id="ct-q" name="q" type="search" defaultValue={f.q} className={fieldCls} />
        </div>
        {shownCampuses.length > 1 && <FilterPick id="ct-campus" name="campus" label={t("label.campus")} value={f.campus} all={t("common.all")} options={shownCampuses.map((c) => [c.id, c.name])} />}
        <FilterPick id="ct-cat" name="category" label={t("library.field.category")} value={f.category} all={t("common.all")} options={list.categories.map((c) => [c, c])} />
        <FilterPick id="ct-av" name="availability" label={t("library.search.availability")} value={f.availability} all={t("common.all")} options={AVAILABILITY.map((a) => [a, t(`library.search.${a}`)])} />
        <FilterPick id="ct-arch" name="archived" label={t("common.status")} value={f.archived} all={t("library.catalogue.current")} options={[["1", t("library.catalogue.archived")]]} />
        <div className="flex flex-wrap items-end gap-2">
          <button type="submit" className={buttonClass("secondary")}>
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
      <p className="mb-2 text-sm text-ink-muted" aria-live="polite">
        {t("library.catalogue.count", { n: list.total })}
      </p>
      <Card>
        {list.rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title={t("library.search.noMatch")} body={t("library.search.noMatchBody")} />
          ) : (
            <EmptyState icon={LibraryBig} title={t("library.catalogue.empty")} body={t("library.catalogue.emptyBody")} actions={add} />
          )
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/${r.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                  <ItemLine title={r.title} author={r.author} facts={[r.category, r.published_year ? String(r.published_year) : null, r.isbn]} />
                  <span className="flex flex-wrap gap-1.5">
                    {r.copies === 0 ? (
                      <Badge>{t("library.catalogue.noCopies")}</Badge>
                    ) : (
                      <Badge tone={r.available > 0 ? "ok" : "warn"} icon={r.available > 0 ? CheckCircle2 : Clock}>
                        {t("library.search.availableOf", { n: r.available, total: r.copies })}
                      </Badge>
                    )}
                    {r.set_aside > 0 && <CopyBadge state="set_aside" t={t} />}
                    {r.lost > 0 && <CopyBadge state="lost" t={t} />}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(base, { ...f, page: p > 1 ? p : "" })} />
      </Card>
    </>
  );
}
