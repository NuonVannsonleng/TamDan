import Link from "next/link";
import { notFound } from "next/navigation";
import { LogOut, Search, Wrench } from "lucide-react";
import { Badge, Card, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { ASSET_STATUSES, listAssets } from "@/server/services/inventory";
import { ItemLine, first, pageParam, type SP } from "../../library/parts";
import { FilterPick } from "../../library/reader";
import { Pagination, fieldCls, hrefWith } from "../../students/people-ui";
import { AssetBadge, InventoryOff, InventoryTabs, ReturnBadge } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("inventory.equipment.title") };
}

const STATES = ["overdue", "assigned", "free"] as const;

/** Every tagged piece and who has it. Overdue returns come first. */
export default async function EquipmentPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) notFound();
  const base = `/w/${slug}/inventory/equipment`;
  const f = {
    q: first(sp.q).slice(0, 100),
    state: STATES.find((s) => s === first(sp.state)) ?? "",
    status: ASSET_STATUSES.find((s) => s === first(sp.status)) ?? "",
    campus: first(sp.campus),
  };
  const [list, campuses] = await Promise.all([listAssets(ctx, { q: f.q, state: f.state, status: f.status, campusId: f.campus, page: pageParam(sp.page) }), listCampuses(ctx)]);
  const shownCampuses = campuses.filter((c) => inCampusScope(ctx, "inventory.manage", c.id));
  const filtered = Object.values(f).some(Boolean);

  return (
    <>
      <PageHeader title={t("inventory.equipment.title")} description={t("inventory.equipment.intro")} />
      <InventoryTabs slug={slug} active="equipment" mine={ctx.isEmployee} t={t} />
      <form method="get" action={base} role="search" className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4">
          <label htmlFor="eq-q" className="mb-1 block text-sm font-medium text-ink">
            {t("inventory.equipment.search")}
          </label>
          <input id="eq-q" name="q" type="search" defaultValue={f.q} className={fieldCls} />
        </div>
        <FilterPick id="eq-state" name="state" label={t("inventory.equipment.who")} value={f.state} all={t("common.all")} options={STATES.map((s) => [s, t(`inventory.equipment.${s}`)])} />
        <FilterPick id="eq-status" name="status" label={t("common.status")} value={f.status} all={t("common.all")} options={ASSET_STATUSES.map((s) => [s, t(`inventory.status.${s}`)])} />
        {shownCampuses.length > 1 && <FilterPick id="eq-campus" name="campus" label={t("label.campus")} value={f.campus} all={t("common.all")} options={shownCampuses.map((c) => [c.id, c.name])} />}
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
          <EmptyState
            icon={Wrench}
            title={t(filtered ? "inventory.equipment.noMatch" : "inventory.equipment.empty")}
            body={t(filtered ? "inventory.items.noMatchBody" : "inventory.equipment.emptyBody")}
            actions={!filtered && <LinkButton href={`/w/${slug}/inventory/items/new`}>{t("inventory.items.add")}</LinkButton>}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((a) => (
              <li key={a.id}>
                <Link href={`${base}/${a.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                  <div className="min-w-0">
                    <ItemLine title={`${a.item_name} · ${a.tag}`} facts={[a.location_name, a.campus_name, t(`inventory.condition.${a.condition}`)]} />
                    {a.assignment && <p className="break-words text-sm text-ink">{[a.assignment.name, a.assignment.number, a.assignment.detail].filter(Boolean).join(" · ")}</p>}
                  </div>
                  <span className="flex flex-wrap gap-1.5">
                    <AssetBadge asset={a} t={t} />
                    <ReturnBadge dueOn={a.assignment?.due_on ?? null} daysLate={a.days_late} locale={locale} t={t} />
                    {a.assignment?.left && (
                      <Badge tone="warn" icon={LogOut}>
                        {t("inventory.assign.left")}
                      </Badge>
                    )}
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
