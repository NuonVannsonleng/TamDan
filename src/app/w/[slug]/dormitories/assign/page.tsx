import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { BedDouble } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { freeRooms, listDormitories } from "@/server/services/dormitories";
import { isIsoDate } from "@/lib/dates";
import { firstParam, type SearchParams } from "../../transport/parts";
import { DormitoriesOff, DormitoryTabs } from "../parts";
import { ReserveForm } from "../stay-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.assign.title") };
}

/** Dates first, because they decide which rooms have a bed free; then the learner and the room. */
export default async function AssignPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const title = t("dormitories.assign.title");
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={title} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const base = `/w/${slug}/dormitories`;
  const wanted = { start: firstParam(sp.start), end: firstParam(sp.end) };
  const start = isIsoDate(wanted.start) ? wanted.start : ctx.today;
  const badEnd = isIsoDate(wanted.end) && wanted.end < start;
  const end = isIsoDate(wanted.end) && !badEnd ? wanted.end : "";
  const dormitories = (await listDormitories(ctx)).rows;
  const dormitoryId = dormitories.find((d) => d.id === firstParam(sp.dormitory))?.id;
  const rooms = badEnd ? [] : await freeRooms(ctx, { start, end, dormitoryId });
  return (
    <>
      <PageHeader title={title} />
      <DormitoryTabs slug={slug} active="assign" t={t} />
      <div className="max-w-2xl space-y-5">
        <Card>
          <CardHeader title={t("dormitories.assign.dates")} description={t("dormitories.assign.datesIntro")} />
          <form method="get" action={`${base}/assign`} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
            {firstParam(sp.room) && <input type="hidden" name="room" value={firstParam(sp.room)} />}
            <div>
              <label htmlFor="as-start" className="mb-1 block text-sm font-medium text-ink">
                {t("dormitories.assign.start")}
              </label>
              <input id="as-start" type="date" name="start" required defaultValue={start} className={inputClass} />
            </div>
            <div>
              <label htmlFor="as-end" className="mb-1 block text-sm font-medium text-ink">
                {t("dormitories.assign.end")}
              </label>
              <input id="as-end" type="date" name="end" defaultValue={wanted.end ?? ""} aria-describedby="as-end-hint" aria-invalid={badEnd} className={inputClass} />
              <p id="as-end-hint" className={badEnd ? "mt-1 text-sm text-danger" : "mt-1 text-xs text-ink-muted"}>
                {t(badEnd ? "v.dateOrder" : "dormitories.assign.endHint")}
              </p>
            </div>
            {dormitories.length > 1 && (
              <div className="sm:col-span-2">
                <label htmlFor="as-dorm" className="mb-1 block text-sm font-medium text-ink">
                  {t("dormitories.filter.dormitory")}
                </label>
                <select id="as-dorm" name="dormitory" defaultValue={dormitoryId ?? ""} className={inputClass}>
                  <option value="">{t("common.all")}</option>
                  {dormitories.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button type="submit" className={buttonClass("secondary", "md", "sm:justify-self-start")}>
              {t("dormitories.assign.showRooms")}
            </button>
          </form>
        </Card>
        <Alert tone="info" title={t("dormitories.assign.rulesTitle")}>
          {t("dormitories.assign.rulesBody")}
        </Alert>
        <Card>
          <CardHeader title={t("dormitories.assign.who")} />
          {rooms.length === 0 ? (
            dormitories.length === 0 ? (
              <EmptyState icon={BedDouble} title={t("dormitories.dormitory.empty")} body={t("dormitories.dormitory.emptyBody")} actions={<LinkButton href={`${base}/new`}>{t("dormitories.dormitory.new")}</LinkButton>} />
            ) : (
              <EmptyState icon={BedDouble} title={t("dormitories.assign.noRooms")} body={t("dormitories.assign.noRoomsBody")} />
            )
          ) : (
            <div className="p-4 sm:p-5">
              {/* New dates mean a new request, so the form starts again with a new key. */}
              <ReserveForm
                key={`${start}-${end}-${dormitoryId ?? ""}`}
                slug={slug}
                requestKey={randomUUID()}
                start={start}
                end={end}
                canCheckIn={start <= ctx.today}
                roomId={firstParam(sp.room)}
                rooms={rooms.map((r) => ({ id: r.id, name: r.name, dormitory: r.dormitory_name, free: r.free, beds: r.beds }))}
              />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
