import { notFound } from "next/navigation";
import { UserPlus, Users } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { PAGE_SIZE, listDormitories, listStays, type StayStatus } from "@/server/services/dormitories";
import { Pager, firstParam, pageParam, withQuery, type SearchParams } from "../../transport/parts";
import { DormitoriesOff, DormitoryTabs, StayList } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.stay.title") };
}

const STATUSES: StayStatus[] = ["checked_in", "reserved", "checked_out", "cancelled"];

export default async function StaysPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={t("dormitories.stay.title")} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const base = `/w/${slug}/dormitories`;
  const dormitories = (await listDormitories(ctx)).rows;
  const q = firstParam(sp.q)?.trim() ?? "";
  const status = STATUSES.find((s) => s === firstParam(sp.status));
  const dormitoryId = dormitories.find((d) => d.id === firstParam(sp.dormitory))?.id;
  const list = await listStays(ctx, { q, status, dormitoryId, page: pageParam(sp.page) });
  return (
    <>
      <PageHeader
        title={t("dormitories.stay.title")}
        description={t("dormitories.stay.intro")}
        actions={
          <LinkButton href={`${base}/assign`}>
            <UserPlus aria-hidden className="h-4 w-4" />
            {t("dormitories.tabs.assign")}
          </LinkButton>
        }
      />
      <DormitoryTabs slug={slug} active="stays" t={t} />
      <form method="get" action={`${base}/stays`} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="min-w-0 sm:flex-1">
          <label htmlFor="st-q" className="mb-1 block text-sm font-medium text-ink">
            {t("dormitories.filter.search")}
          </label>
          <input id="st-q" type="search" name="q" defaultValue={q} className={inputClass} />
        </div>
        <div className="min-w-0">
          <label htmlFor="st-dorm" className="mb-1 block text-sm font-medium text-ink">
            {t("dormitories.filter.dormitory")}
          </label>
          <select id="st-dorm" name="dormitory" defaultValue={dormitoryId ?? ""} className={inputClass}>
            <option value="">{t("common.all")}</option>
            {dormitories.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="st-status" className="mb-1 block text-sm font-medium text-ink">
            {t("dormitories.filter.status")}
          </label>
          <select id="st-status" name="status" defaultValue={status ?? ""} className={inputClass}>
            <option value="">{t("dormitories.stay.all")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`dormitories.stay.status.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.filter")}
        </button>
      </form>
      <Card aria-labelledby="list">
        <CardHeader id="list" title={t(status ? `dormitories.stay.status.${status}` : "dormitories.stay.all")} />
        {list.rows.length > 0 ? (
          <StayList rows={list.rows} slug={slug} t={t} locale={locale} />
        ) : q || status || dormitoryId ? (
          <EmptyState
            icon={Users}
            title={t("dormitories.filter.none")}
            actions={
              <LinkButton href={`${base}/stays`} variant="secondary">
                {t("dormitories.filter.clear")}
              </LinkButton>
            }
          />
        ) : (
          <EmptyState icon={Users} title={t("dormitories.stay.empty")} body={t("dormitories.stay.emptyBody")} actions={<LinkButton href={`${base}/assign`}>{t("dormitories.tabs.assign")}</LinkButton>} />
        )}
      </Card>
      <Pager
        page={list.page}
        total={list.total}
        size={PAGE_SIZE}
        label={t("dormitories.pager.label")}
        text={(page, pages) => t("dormitories.pager.of", { page, pages })}
        href={(page) => withQuery(`${base}/stays`, { q, status, dormitory: dormitoryId, page })}
      />
    </>
  );
}
