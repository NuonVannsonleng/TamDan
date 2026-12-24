import Link from "next/link";
import { notFound } from "next/navigation";
import { BedDouble, Plus, UserPlus } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { dormitoryAttention, listDormitories } from "@/server/services/dormitories";
import { fmtDate } from "../attendance/format";
import { AttentionItem, firstParam, withQuery, type SearchParams } from "../transport/parts";
import { DormitoriesOff, DormitoryTabs, FreeBadge, bedText } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.title") };
}

export default async function DormitoriesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={t("dormitories.title")} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const base = `/w/${slug}/dormitories`;
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "dormitory.manage", c.id));
  const campusId = campuses.find((c) => c.id === firstParam(sp.campus))?.id;
  const archived = firstParam(sp.show) === "archived";
  const [{ date, rows }, a] = await Promise.all([listDormitories(ctx, { date: firstParam(sp.date), campusId, archived }), dormitoryAttention(ctx)]);
  const day = (iso: string | null) => (iso ? fmtDate(locale, iso) : "");
  const sum = (k: "beds" | "in_use" | "reserved" | "free") => rows.reduce((n, r) => n + r[k], 0);
  const items = [
    ...a.overfull.map((r) => ({ key: `room-${r.room_id}`, title: undefined, text: t("dormitories.attention.overfull", { room: r.room_name, dormitory: r.dormitory_name, used: r.used, beds: r.beds }), href: `${base}/rooms/${r.room_id}` })),
    ...a.overstays.map((s) => ({ key: `o-${s.id}`, title: s.display_name, text: t("dormitories.attention.overstay", { date: day(s.end_date) }), href: `${base}/stays/${s.id}` })),
    ...a.inactive.map((s) => ({ key: `i-${s.id}`, title: s.display_name, text: t("dormitories.attention.inactive"), href: `${base}/stays/${s.id}` })),
    ...a.late.map((s) => ({ key: `l-${s.id}`, title: s.display_name, text: t("dormitories.attention.late", { date: day(s.start_date) }), href: `${base}/stays/${s.id}` })),
    ...a.lapsed.map((s) => ({ key: `p-${s.id}`, title: s.display_name, text: t("dormitories.attention.lapsed", { date: day(s.end_date) }), href: `${base}/stays/${s.id}` })),
  ];

  return (
    <>
      <PageHeader
        title={t("dormitories.title")}
        description={t("dormitories.intro")}
        actions={
          <>
            <LinkButton href={`${base}/assign`}>
              <UserPlus aria-hidden className="h-4 w-4" />
              {t("dormitories.tabs.assign")}
            </LinkButton>
            <LinkButton href={`${base}/new`} variant="secondary">
              <Plus aria-hidden className="h-4 w-4" />
              {t("dormitories.dormitory.new")}
            </LinkButton>
          </>
        }
      />
      <DormitoryTabs slug={slug} active="overview" t={t} />

      {items.length > 0 && (
        <Card className="mb-5" aria-labelledby="attention">
          <CardHeader id="attention" title={t("dormitories.attention.title")} description={t("dormitories.attention.intro")} />
          <ul className="divide-y divide-line">
            {items.map((x) => (
              <AttentionItem key={x.key} title={x.title} text={x.text} href={x.href} link={t("dormitories.attention.open")} />
            ))}
          </ul>
        </Card>
      )}

      <form method="get" action={base} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        <div>
          <label htmlFor="do-date" className="mb-1 block text-sm font-medium text-ink">
            {t("dormitories.filter.date")}
          </label>
          <input id="do-date" type="date" name="date" defaultValue={date} className={inputClass} />
        </div>
        {campuses.length > 1 && (
          <div>
            <label htmlFor="do-campus" className="mb-1 block text-sm font-medium text-ink">
              {t("dormitories.filter.campus")}
            </label>
            <select id="do-campus" name="campus" defaultValue={campusId ?? ""} className={inputClass}>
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
          <label htmlFor="do-show" className="mb-1 block text-sm font-medium text-ink">
            {t("dormitories.filter.show")}
          </label>
          <select id="do-show" name="show" defaultValue={archived ? "archived" : ""} className={inputClass}>
            <option value="">{t("dormitories.filter.current")}</option>
            <option value="archived">{t("dormitories.filter.archived")}</option>
          </select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.filter")}
        </button>
      </form>

      {rows.length === 0 ? (
        <Card>
          {campusId || archived ? (
            <EmptyState
              icon={BedDouble}
              title={t("dormitories.filter.none")}
              actions={
                <LinkButton href={base} variant="secondary">
                  {t("dormitories.filter.clear")}
                </LinkButton>
              }
            />
          ) : (
            <EmptyState icon={BedDouble} title={t("dormitories.dormitory.empty")} body={t("dormitories.dormitory.emptyBody")} actions={<LinkButton href={`${base}/new`}>{t("dormitories.dormitory.new")}</LinkButton>} />
          )}
        </Card>
      ) : (
        <section aria-labelledby="beds">
          <h2 id="beds" className="mb-3 text-base font-semibold text-ink">
            {t("dormitories.beds.label", { date: day(date) })}
          </h2>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={t("dormitories.beds.total")} value={sum("beds")} />
            <Stat label={t("dormitories.beds.in_use")} value={sum("in_use")} />
            <Stat label={t("dormitories.beds.reserved")} value={sum("reserved")} />
            <Stat label={t("dormitories.beds.free")} value={sum("free")} />
          </div>
          <Card>
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.id} className="px-4 py-3 text-sm sm:px-5">
                  <p className="flex flex-wrap items-center gap-2">
                    <Link href={withQuery(`${base}/${r.id}`, { date: date === ctx.today ? "" : date })} className="inline-flex min-h-10 items-center font-medium break-words text-brand-700 hover:underline">
                      {r.name}
                    </Link>
                    {r.beds > 0 && <FreeBadge b={r} t={t} />}
                  </p>
                  <p className="break-words text-ink-muted">{[campuses.length > 1 && r.campus_name, t("dormitories.beds.rooms", { n: r.rooms })].filter(Boolean).join(" · ")}</p>
                  <p className="text-ink tabular-nums">{bedText(t, r)}</p>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </>
  );
}
