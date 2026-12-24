import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Boxes, Download, Plus, Search } from "lucide-react";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Stat, buttonClass } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { inventorySummary, listItems } from "@/server/services/inventory";
import { ItemLine, first, pageParam, type SP } from "../library/parts";
import { FilterPick } from "../library/reader";
import { Pagination, fieldCls, hrefWith } from "../students/people-ui";
import { InventoryOff, InventoryTabs, LowBadge } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("inventory.title") };
}

/** Everything the institution counts or tags. Low stock comes first. */
export default async function InventoryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/inventory`;
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) {
    if (ctx.isEmployee) redirect(`${base}/mine`);
    notFound();
  }
  const f = {
    q: first(sp.q).slice(0, 100),
    kind: ["stock", "asset"].find((k) => k === first(sp.kind)) ?? "",
    campus: first(sp.campus),
    category: first(sp.category),
    low: first(sp.low) === "1" ? "1" : "",
    archived: first(sp.archived) === "1" ? "1" : "",
  };
  const [list, sum, campuses] = await Promise.all([
    listItems(ctx, { q: f.q, kind: f.kind, campusId: f.campus, category: f.category, low: !!f.low, archived: !!f.archived, page: pageParam(sp.page) }),
    inventorySummary(ctx),
    listCampuses(ctx),
  ]);
  const shownCampuses = campuses.filter((c) => inCampusScope(ctx, "inventory.manage", c.id));
  const filtered = Object.values(f).some(Boolean);
  const add = (
    <LinkButton href={`${base}/items/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("inventory.items.add")}
    </LinkButton>
  );

  return (
    <>
      <PageHeader
        title={t("inventory.title")}
        description={t("inventory.items.intro")}
        actions={
          <>
            {add}
            <a href={`/api/w/${slug}/inventory/stock`} download className={buttonClass("secondary")}>
              <Download aria-hidden className="h-4 w-4" />
              {t("inventory.items.export")}
            </a>
          </>
        }
      />
      <InventoryTabs slug={slug} active="items" mine={ctx.isEmployee} t={t} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("inventory.summary.low")} value={sum.low} href={`${base}?low=1`} tone={sum.low ? "warn" : undefined} />
        <Stat label={t("inventory.summary.overdue")} value={sum.overdue} href={`${base}/equipment?state=overdue`} tone={sum.overdue ? "warn" : undefined} />
        <Stat label={t("inventory.summary.assigned")} value={sum.assigned} href={`${base}/equipment?state=assigned`} />
        <Stat label={t("inventory.summary.repair")} value={sum.repair} href={`${base}/equipment?status=repair`} />
      </div>
      <form method="get" action={base} role="search" className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4">
          <label htmlFor="iv-q" className="mb-1 block text-sm font-medium text-ink">
            {t("inventory.items.search")}
          </label>
          <input id="iv-q" name="q" type="search" defaultValue={f.q} className={fieldCls} />
        </div>
        <FilterPick id="iv-kind" name="kind" label={t("inventory.field.kind")} value={f.kind} all={t("common.all")} options={(["stock", "asset"] as const).map((k) => [k, t(`inventory.kind.${k}`)])} />
        {shownCampuses.length > 1 && <FilterPick id="iv-campus" name="campus" label={t("label.campus")} value={f.campus} all={t("common.all")} options={shownCampuses.map((c) => [c.id, c.name])} />}
        <FilterPick id="iv-cat" name="category" label={t("inventory.field.category")} value={f.category} all={t("common.all")} options={list.categories.map((c) => [c, c])} />
        <FilterPick id="iv-low" name="low" label={t("inventory.items.level")} value={f.low} all={t("common.all")} options={[["1", t("inventory.items.low")]]} />
        <FilterPick id="iv-arch" name="archived" label={t("common.status")} value={f.archived} all={t("inventory.items.current")} options={[["1", t("inventory.items.archived")]]} />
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
      <Card>
        {list.rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title={t("inventory.items.noMatch")} body={t("inventory.items.noMatchBody")} />
          ) : (
            <EmptyState icon={Boxes} title={t("inventory.items.empty")} body={t("inventory.items.emptyBody")} actions={add} />
          )
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/items/${r.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                  <ItemLine title={r.name} facts={[t(`inventory.kind.${r.kind}`), r.code, r.category]} />
                  <span className="flex flex-wrap items-center gap-1.5">
                    {r.low && <LowBadge t={t} />}
                    <Badge>{r.kind === "stock" ? t("inventory.items.onHand", { n: r.on_hand, unit: r.unit }) : t("inventory.items.pieces", { n: r.on_hand, assigned: r.assigned })}</Badge>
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
