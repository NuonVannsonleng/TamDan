import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Bus, Plus, UserPlus } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { DIRECTIONS, PAGE_SIZE, listRoutes, transportAttention } from "@/server/services/transport";
import { fmtDate } from "../attendance/format";
import { AttentionItem, Pager, TransportOff, TransportTabs, firstParam, pageParam, withQuery, type SearchParams } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("transport.title") };
}

export default async function TransportPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={t("transport.title")} />;
  if (!can(ctx, "transport.manage")) notFound();
  const base = `/w/${slug}/transport`;
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "transport.manage", c.id));
  const q = firstParam(sp.q)?.trim() ?? "";
  const campusId = campuses.find((c) => c.id === firstParam(sp.campus))?.id;
  const archived = firstParam(sp.show) === "archived";
  const [list, attention] = await Promise.all([listRoutes(ctx, { q, campusId, archived, page: pageParam(sp.page) }), transportAttention(ctx)]);
  const filtered = !!q || !!campusId || archived;
  const nothing = !attention.riders.length && !attention.staff.length && !attention.incomplete.length && !attention.openTrips.length;

  return (
    <>
      <PageHeader
        title={t("transport.title")}
        description={t("transport.intro")}
        actions={
          <>
            <LinkButton href={`${base}/riders/new`}>
              <UserPlus aria-hidden className="h-4 w-4" />
              {t("transport.rider.assign")}
            </LinkButton>
            <LinkButton href={`${base}/routes/new`} variant="secondary">
              <Plus aria-hidden className="h-4 w-4" />
              {t("transport.route.new")}
            </LinkButton>
          </>
        }
      />
      <TransportTabs slug={slug} active="routes" t={t} />

      {!nothing && (
        <Card className="mb-5" aria-labelledby="attention">
          <CardHeader id="attention" title={t("transport.attention.title")} description={t("transport.attention.intro")} />
          <ul className="divide-y divide-line">
            {attention.riders.map((r) => (
              <AttentionItem key={r.id} title={r.display_name} text={t("transport.attention.rider", { route: r.route_name })} href={`${base}/riders/${r.id}`} link={t("transport.attention.open")} />
            ))}
            {attention.staff.map((s) => (
              <AttentionItem key={`${s.route_id}-${s.role}`} title={s.name} text={t(`transport.attention.${s.role}`, { route: s.route_name })} href={`${base}/routes/${s.route_id}/edit`} link={t("transport.attention.chooseStaff")} />
            ))}
            {attention.openTrips.map((o) => (
              <AttentionItem
                key={`${o.route_id}-${o.direction}-${o.trip_date}`}
                text={t("transport.attention.openTrip", { route: o.route_name, direction: t(`transport.direction.${o.direction}`), date: fmtDate(locale, o.trip_date) })}
                href={`${base}/trips/${o.route_id}/${o.direction}?date=${o.trip_date}`}
                link={t("transport.attention.open")}
              />
            ))}
            {attention.incomplete.map((x) => (
              <AttentionItem key={`${x.route_id}-${x.missing}`} text={t(x.missing === "vehicle" ? "transport.attention.noVehicle" : "transport.attention.noDriver", { route: x.route_name })} href={`${base}/routes/${x.route_id}/edit`} link={t("transport.attention.chooseVehicle")} />
            ))}
          </ul>
        </Card>
      )}

      <form method="get" action={base} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="sm:flex-1">
          <label htmlFor="tr-q" className="mb-1 block text-sm font-medium text-ink">
            {t("transport.filter.search")}
          </label>
          <input id="tr-q" type="search" name="q" defaultValue={q} className={inputClass} />
        </div>
        {campuses.length > 1 && (
          <div>
            <label htmlFor="tr-campus" className="mb-1 block text-sm font-medium text-ink">
              {t("transport.filter.campus")}
            </label>
            <select id="tr-campus" name="campus" defaultValue={campusId ?? ""} className={inputClass}>
              <option value="">{t("common.all")}</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="tr-show" className="mb-1 block text-sm font-medium text-ink">
            {t("transport.filter.show")}
          </label>
          <select id="tr-show" name="show" defaultValue={archived ? "archived" : ""} className={inputClass}>
            <option value="">{t("transport.filter.current")}</option>
            <option value="archived">{t("transport.filter.archived")}</option>
          </select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.filter")}
        </button>
      </form>

      <Card aria-labelledby="routes">
        <CardHeader id="routes" title={t("transport.tabs.routes")} />
        {list.rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Bus} title={t("transport.filter.none")} actions={<LinkButton href={base} variant="secondary">{t("transport.filter.clear")}</LinkButton>} />
          ) : (
            <EmptyState
              icon={Bus}
              title={t("transport.route.empty")}
              body={t("transport.route.emptyBody")}
              actions={
                <>
                  <LinkButton href={`${base}/vehicles`}>{t("transport.vehicle.add")}</LinkButton>
                  <LinkButton href={`${base}/routes/new`} variant="secondary">
                    {t("transport.route.new")}
                  </LinkButton>
                </>
              }
            />
          )
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((r) => (
              <li key={r.id} className="px-4 py-3 text-sm sm:px-5">
                <p className="flex flex-wrap items-center gap-2">
                  <Link href={`${base}/routes/${r.id}`} className="inline-flex min-h-10 items-center font-medium break-words text-brand-700 hover:underline">
                    {r.name}
                  </Link>
                  {r.clashes.length > 0 && (
                    <Badge tone="warn" icon={AlertTriangle}>
                      {t("transport.clash.badge")}
                    </Badge>
                  )}
                </p>
                <p className="break-words text-ink-muted">
                  {[campuses.length > 1 && r.campus_name, r.vehicle ? [r.vehicle, r.plate].filter(Boolean).join(" ") : t("transport.route.noVehicle"), r.driver ?? t("transport.route.noDriver"), t("transport.route.stopCount", { n: r.stops })].filter(Boolean).join(" · ")}
                </p>
                {!r.archived && (
                  <p className="mt-1 flex flex-wrap gap-x-4 text-ink tabular-nums">
                    {DIRECTIONS.map((d) => (
                      <span key={d}>{t(r.seats === null ? "transport.route.noSeats" : "transport.route.seatsToday", { direction: t(`transport.direction.${d}`), used: r[d], seats: r.seats })}</span>
                    ))}
                  </p>
                )}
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
        href={(page) => withQuery(base, { q, campus: campusId, show: archived ? "archived" : "", page })}
      />
    </>
  );
}
