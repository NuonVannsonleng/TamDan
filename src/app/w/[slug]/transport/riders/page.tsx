import { notFound } from "next/navigation";
import { UserPlus, Users } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { PAGE_SIZE, listRiders, placeOptions, type RiderState } from "@/server/services/transport";
import { Pager, RiderLine, TransportOff, TransportTabs, firstParam, pageParam, withQuery, type SearchParams } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("transport.rider.title") };
}

const STATES = ["current", "upcoming", "ended"] as const satisfies readonly RiderState[];

export default async function RidersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.rider.title")} />;
  if (!can(ctx, "transport.manage")) notFound();
  const base = `/w/${slug}/transport/riders`;
  const routes = await placeOptions(ctx);
  const q = firstParam(sp.q)?.trim() ?? "";
  const routeId = routes.find((r) => r.id === firstParam(sp.route))?.id;
  const state = STATES.find((s) => s === firstParam(sp.state));
  const list = await listRiders(ctx, { q, routeId, state, page: pageParam(sp.page) });
  return (
    <>
      <PageHeader
        title={t("transport.rider.title")}
        description={t("transport.rider.intro")}
        actions={
          <LinkButton href={`${base}/new`}>
            <UserPlus aria-hidden className="h-4 w-4" />
            {t("transport.rider.assign")}
          </LinkButton>
        }
      />
      <TransportTabs slug={slug} active="riders" t={t} />
      <form method="get" action={base} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="min-w-0 sm:flex-1">
          <label htmlFor="rd-q" className="mb-1 block text-sm font-medium text-ink">
            {t("transport.filter.search")}
          </label>
          <input id="rd-q" type="search" name="q" defaultValue={q} className={inputClass} />
        </div>
        <div className="min-w-0">
          <label htmlFor="rd-route" className="mb-1 block text-sm font-medium text-ink">
            {t("transport.filter.route")}
          </label>
          <select id="rd-route" name="route" defaultValue={routeId ?? ""} className={inputClass}>
            <option value="">{t("common.all")}</option>
            {routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="rd-state" className="mb-1 block text-sm font-medium text-ink">
            {t("transport.filter.state")}
          </label>
          <select id="rd-state" name="state" defaultValue={state ?? ""} className={inputClass}>
            <option value="">{t("transport.rider.state.all")}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {t(`transport.rider.state.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.filter")}
        </button>
      </form>
      <Card aria-labelledby="list">
        <CardHeader id="list" title={t(`transport.rider.state.${state ?? "all"}`)} />
        {list.rows.length === 0 ? (
          q || routeId || state ? (
            <EmptyState
              icon={Users}
              title={t("transport.filter.none")}
              actions={
                <LinkButton href={base} variant="secondary">
                  {t("transport.filter.clear")}
                </LinkButton>
              }
            />
          ) : (
            <EmptyState icon={Users} title={t("transport.rider.empty")} body={t("transport.rider.emptyBody")} actions={<LinkButton href={`${base}/new`}>{t("transport.rider.assign")}</LinkButton>} />
          )
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <RiderLine r={r} t={t} locale={locale} />
                <LinkButton href={`${base}/${r.id}`} variant="secondary" size="sm" className="min-h-10">
                  {t("transport.rider.open")}
                  <span className="sr-only">: {r.display_name}</span>
                </LinkButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Pager
        page={list.page}
        total={list.total}
        size={PAGE_SIZE}
        label={t("transport.pager.label")}
        text={(page, pages) => t("transport.pager.of", { page, pages })}
        href={(page) => withQuery(base, { q, route: routeId, state, page })}
      />
    </>
  );
}
