import type { ReactNode } from "react";
import { BedDouble } from "lucide-react";
import { Card, CardHeader, DefList, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { myRoom } from "@/server/services/dormitories";
import { fmtDate } from "../../attendance/format";
import { NotAvailable } from "../../transport/parts";
import { DormitoriesOff, StatusBadge, stayPeriod } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.mine.title") };
}

/** The learner's own room only. Nobody else in the room is named or counted here. */
export default async function MyRoomPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const title = t("dormitories.mine.title");
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={title} />;
  if (!ctx.isStudent) return <NotAvailable title={title} heading={t("dormitories.mine.noAccess")} body={t("dormitories.mine.noAccessBody")} icon={BedDouble} />;
  const { current: c, history } = await myRoom(ctx);
  const facts: [ReactNode, ReactNode][] = c
    ? [
        [t("dormitories.mine.from"), fmtDate(locale, c.start_date)],
        [t("dormitories.mine.until"), c.end_date ? fmtDate(locale, c.end_date) : t("dormitories.mine.open")],
      ]
    : [];
  if (c?.checked_in_on) facts.push([t("dormitories.mine.checkedIn"), fmtDate(locale, c.checked_in_on)]);
  return (
    <>
      <PageHeader title={title} description={t("dormitories.mine.intro")} />
      <div className="space-y-5">
        {!c ? (
          <Card>
            <EmptyState icon={BedDouble} title={t("dormitories.mine.none")} body={t("dormitories.mine.noneBody")} />
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader title={t("dormitories.mine.room", { room: c.room_name })} description={[c.dormitory_name, c.floor, c.campus_name].filter(Boolean).join(" · ")} actions={<StatusBadge status={c.status} t={t} />} />
              <div className="space-y-4 p-4 sm:p-5">
                <p className="font-medium text-ink">{t(c.status === "checked_in" ? "dormitories.mine.living" : "dormitories.mine.reserved")}</p>
                <DefList items={facts} />
              </div>
            </Card>
            {c.rules_note && (
              <Card>
                <CardHeader title={t("dormitories.mine.rules")} description={c.dormitory_name} />
                <p className="px-4 py-4 text-sm break-words whitespace-pre-line text-ink sm:px-5">{c.rules_note}</p>
              </Card>
            )}
          </>
        )}
        {history.length > 0 && (
          <Card>
            <CardHeader title={t("dormitories.mine.history")} />
            <ul className="divide-y divide-line">
              {history.map((h) => (
                <li key={h.id} className="space-y-1 px-4 py-3 text-sm sm:px-5">
                  <p className="flex flex-wrap items-center gap-2 font-medium break-words text-ink">
                    {t("dormitories.mine.room", { room: h.room_name })} · {h.dormitory_name}
                    <StatusBadge status={h.status} t={t} />
                  </p>
                  <p className="text-ink-muted">{stayPeriod(t, locale, h)}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
