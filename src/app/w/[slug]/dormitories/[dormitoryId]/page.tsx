import Link from "next/link";
import { notFound } from "next/navigation";
import { Archive, BedDouble, Pencil, UserPlus } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat, buttonClass } from "@/components/ui";
import { ActionButton, inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { PAGE_SIZE, getDormitory } from "@/server/services/dormitories";
import { fmtDate } from "../../attendance/format";
import { Pager, firstParam, pageParam, withQuery, type SearchParams } from "../../transport/parts";
import { missing } from "../../transport/routes/form-page";
import { archiveDormitoryAction } from "../actions";
import { DormitoriesOff, FreeBadge, bedText } from "../parts";
import { RoomForm } from "../setup-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.filter.dormitory") };
}

export default async function DormitoryPage({ params, searchParams }: { params: Promise<{ slug: string; dormitoryId: string }>; searchParams: SearchParams }) {
  const { slug, dormitoryId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={t("dormitories.title")} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const q = firstParam(sp.q)?.trim() ?? "";
  const onlyFree = firstParam(sp.free) === "1";
  const archived = firstParam(sp.show) === "archived";
  const { dormitory: d, date, totals, rooms, total, page } = await getDormitory(ctx, dormitoryId, { date: firstParam(sp.date), q, onlyFree, archived, page: pageParam(sp.page) }).catch(missing);
  const base = `/w/${slug}/dormitories`;
  const here = `${base}/${d.id}`;
  return (
    <>
      <PageHeader
        title={d.name}
        description={d.campus_name}
        back={{ href: base, label: t("dormitories.title") }}
        actions={
          d.archived ? (
            <ActionButton action={archiveDormitoryAction} hidden={{ slug, id: d.id, archived: "0" }} size="md">
              {t("dormitories.dormitory.restore")}
            </ActionButton>
          ) : (
            <>
              <LinkButton href={`${base}/assign?dormitory=${d.id}`}>
                <UserPlus aria-hidden className="h-4 w-4" />
                {t("dormitories.tabs.assign")}
              </LinkButton>
              <LinkButton href={`${here}/edit`} variant="secondary">
                <Pencil aria-hidden className="h-4 w-4" />
                {t("dormitories.dormitory.edit")}
              </LinkButton>
            </>
          )
        }
      />
      {d.archived && (
        <p className="mb-4">
          <Badge icon={Archive}>{t("dormitories.dormitory.archived")}</Badge>
        </p>
      )}
      <div className="space-y-5">
        <form method="get" action={here} className="grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
          <div>
            <label htmlFor="dr-date" className="mb-1 block text-sm font-medium text-ink">
              {t("dormitories.filter.date")}
            </label>
            <input id="dr-date" type="date" name="date" defaultValue={date} className={inputClass} />
          </div>
          <div className="min-w-0 sm:flex-1">
            <label htmlFor="dr-q" className="mb-1 block text-sm font-medium text-ink">
              {t("dormitories.filter.search")}
            </label>
            <input id="dr-q" type="search" name="q" defaultValue={q} className={inputClass} />
          </div>
          <div>
            <label htmlFor="dr-show" className="mb-1 block text-sm font-medium text-ink">
              {t("dormitories.filter.show")}
            </label>
            <select id="dr-show" name="show" defaultValue={archived ? "archived" : ""} className={inputClass}>
              <option value="">{t("dormitories.filter.current")}</option>
              <option value="archived">{t("dormitories.filter.archived")}</option>
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="free" value="1" defaultChecked={onlyFree} className="h-5 w-5 accent-brand-700" />
            {t("dormitories.filter.onlyFree")}
          </label>
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.filter")}
          </button>
        </form>

        <section aria-labelledby="beds">
          <h2 id="beds" className="mb-3 text-base font-semibold text-ink">
            {t("dormitories.beds.label", { date: fmtDate(locale, date) })}
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["beds", "in_use", "reserved", "free"] as const).map((k) => (
              <Stat key={k} label={t(`dormitories.beds.${k === "beds" ? "total" : k}`)} value={totals[k]} />
            ))}
          </div>
        </section>

        <div>
          <Card aria-labelledby="rooms">
            <CardHeader id="rooms" title={t("dormitories.room.title")} />
            {rooms.length === 0 ? (
              q || onlyFree || archived ? (
                <EmptyState
                  icon={BedDouble}
                  title={t("dormitories.room.emptyFiltered")}
                  actions={
                    <LinkButton href={here} variant="secondary">
                      {t("dormitories.filter.clear")}
                    </LinkButton>
                  }
                />
              ) : (
                <EmptyState icon={BedDouble} title={t("dormitories.room.empty")} body={t("dormitories.room.emptyBody")} />
              )
            ) : (
              <ul className="divide-y divide-line">
                {rooms.map((r) => (
                  <li key={r.id} className="px-4 py-3 text-sm sm:px-5">
                    <p className="flex flex-wrap items-center gap-2">
                      <Link href={`${base}/rooms/${r.id}`} className="inline-flex min-h-10 items-center font-medium break-words text-brand-700 hover:underline">
                        {r.name}
                      </Link>
                      {r.floor && <span className="break-words text-ink-muted">{r.floor}</span>}
                      <FreeBadge b={r} t={t} />
                    </p>
                    <p className="text-ink tabular-nums">{bedText(t, r)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Pager
            page={page}
            total={total}
            size={PAGE_SIZE}
            label={t("dormitories.pager.label")}
            text={(p, pages) => t("dormitories.pager.of", { page: p, pages })}
            href={(p) => withQuery(here, { date, q, free: onlyFree ? "1" : "", show: archived ? "archived" : "", page: p })}
          />
        </div>

        {!d.archived && (
          <Card>
            <CardHeader title={t("dormitories.room.add")} />
            <div className="p-4 sm:p-5">
              <RoomForm slug={slug} dormitoryId={d.id} />
            </div>
          </Card>
        )}
        <Card>
          <CardHeader title={t("dormitories.dormitory.rules")} />
          <p className="px-4 py-4 text-sm break-words whitespace-pre-line text-ink sm:px-5">{d.rules_note ?? t("dormitories.dormitory.rulesNone")}</p>
        </Card>
        {!d.archived && (
          <ActionButton action={archiveDormitoryAction} hidden={{ slug, id: d.id, archived: "1" }} variant="ghost" size="md" confirm={t("dormitories.dormitory.archiveConfirm")}>
            <Archive aria-hidden className="h-4 w-4" />
            {t("dormitories.dormitory.archive")}
          </ActionButton>
        )}
      </div>
    </>
  );
}
