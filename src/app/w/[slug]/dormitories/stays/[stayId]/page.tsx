import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Alert, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { freeRooms, getStay } from "@/server/services/dormitories";
import { fmtDate } from "../../../attendance/format";
import { period } from "../../../transport/parts";
import { missing } from "../../../transport/routes/form-page";
import { DormitoriesOff, StayBadges, StayList } from "../../parts";
import { CancelForm, CheckInForm, CheckOutForm, EndDateForm, MoveForm } from "../../stay-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.stay.title") };
}

export default async function StayPage({ params }: { params: Promise<{ slug: string; stayId: string }> }) {
  const { slug, stayId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={t("dormitories.stay.title")} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const { stay: s, rules, history } = await getStay(ctx, stayId).catch(missing);
  const base = `/w/${slug}/dormitories`;
  const ref = { slug, stayId: s.id, version: s.version };
  const living = s.status === "checked_in";
  const reserved = s.status === "reserved";
  const canMove = (living || reserved) && !s.inactive && !s.lapsed;
  // A move starts today for residents, and on the first day for a reservation that is still ahead.
  const moveDay = !living && s.start_date > ctx.today ? s.start_date : ctx.today;
  const end = s.end_date && s.end_date >= ctx.today ? s.end_date : "";
  const rooms = canMove ? (await freeRooms(ctx, { start: moveDay, end })).filter((r) => r.id !== s.room_id) : [];

  const details: [ReactNode, ReactNode][] = [
    [
      t("dormitories.stay.room"),
      <Link key="room" href={`${base}/rooms/${s.room_id}`} className="inline-flex min-h-10 items-center break-words text-brand-700 hover:underline">
        {s.dormitory_name}, {s.room_name}
      </Link>,
    ],
    [t("dormitories.stay.planned"), period(t, locale, "dormitories.stay", s.start_date, s.end_date)],
  ];
  if (s.checked_in_on) details.push([t("dormitories.stay.in"), fmtDate(locale, s.checked_in_on)]);
  if (s.checked_out_on) details.push([t("dormitories.stay.out"), fmtDate(locale, s.checked_out_on)]);
  if (s.close_reason) details.push([t("dormitories.stay.reason"), s.close_reason]);

  const alerts = [
    s.overstay && t("dormitories.attention.overstay", { date: fmtDate(locale, s.end_date!) }),
    s.inactive && t("dormitories.attention.inactive"),
    s.late && t("dormitories.attention.late", { date: fmtDate(locale, s.start_date) }),
    s.lapsed && t("dormitories.attention.lapsed", { date: fmtDate(locale, s.end_date!) }),
  ].filter(Boolean);
  const step = (title: string, intro: string | undefined, form: ReactNode) => (
    <Card>
      <CardHeader title={t(title)} description={intro && t(intro)} />
      <div className="max-w-2xl p-4 sm:p-5">{form}</div>
    </Card>
  );

  return (
    <>
      <PageHeader title={s.display_name} description={[s.local_name !== s.display_name && s.local_name, s.number, s.class_name].filter(Boolean).join(" · ")} back={{ href: `${base}/stays`, label: t("dormitories.stay.title") }} />
      <div className="space-y-5">
        {alerts.length > 0 && (
          <Alert tone="warning">
            {alerts.map((a) => (
              <p key={String(a)}>{a}</p>
            ))}
          </Alert>
        )}
        <Card className="space-y-4 p-4 sm:p-5">
          <p className="flex flex-wrap gap-2">
            <StayBadges s={s} t={t} />
          </p>
          <DefList items={details} />
          {s.moved_from_stay_id && (
            <p className="text-sm">
              <Link href={`${base}/stays/${s.moved_from_stay_id}`} className="inline-flex min-h-10 items-center text-brand-700 hover:underline">
                {t("dormitories.stay.moved")}
              </Link>
            </p>
          )}
        </Card>
        {reserved && !s.inactive && !s.lapsed && step("dormitories.stay.checkIn", "dormitories.stay.checkInIntro", <CheckInForm key={s.version} stay={ref} today={ctx.today} />)}
        {living && step("dormitories.stay.checkOut", "dormitories.stay.checkOutIntro", <CheckOutForm key={s.version} stay={ref} today={ctx.today} min={s.checked_in_on!} />)}
        {canMove &&
          step(
            "dormitories.stay.move",
            living ? "dormitories.stay.moveIntroIn" : "dormitories.stay.moveIntroReserved",
            rooms.length ? (
              <MoveForm
                stay={ref}
                requestKey={randomUUID()}
                date={moveDay}
                end={end}
                living={living}
                today={ctx.today}
                min={s.checked_in_on ?? undefined}
                rooms={rooms.map((r) => ({ id: r.id, name: r.name, dormitory: r.dormitory_name, free: r.free, beds: r.beds }))}
              />
            ) : (
              <p className="text-sm text-ink">{t("dormitories.assign.noRooms")}</p>
            ),
          )}
        {(living || (reserved && !s.lapsed)) && step("dormitories.stay.changeEnd", "dormitories.stay.changeEndIntro", <EndDateForm key={s.version} stay={ref} end={end} />)}
        {reserved && step("dormitories.stay.cancel", undefined, <CancelForm key={s.version} stay={ref} />)}
        {(living || reserved) && rules && (
          <Card>
            <CardHeader title={t("dormitories.stay.rules")} />
            <p className="px-4 py-4 text-sm break-words whitespace-pre-line text-ink sm:px-5">{rules}</p>
          </Card>
        )}
        <Card>
          <CardHeader title={t("dormitories.stay.history")} />
          {history.length ? <StayList rows={history} slug={slug} t={t} locale={locale} /> : <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("dormitories.stay.noHistory")}</p>}
        </Card>
      </div>
    </>
  );
}
