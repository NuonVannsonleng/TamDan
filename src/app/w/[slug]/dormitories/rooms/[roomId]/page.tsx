import { notFound } from "next/navigation";
import { Archive, UserPlus } from "lucide-react";
import { Badge, Card, CardHeader, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { getRoom, type StayRow } from "@/server/services/dormitories";
import { missing } from "../../../transport/routes/form-page";
import { archiveRoomAction } from "../../actions";
import { DormitoriesOff, FreeBadge, StayList, bedText } from "../../parts";
import { RoomForm } from "../../setup-forms";

export async function generateMetadata() {
  return { title: (await getT())("dormitories.stay.room") };
}

export default async function RoomPage({ params }: { params: Promise<{ slug: string; roomId: string }> }) {
  const { slug, roomId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "dormitories")) return <DormitoriesOff t={t} title={t("dormitories.title")} />;
  if (!can(ctx, "dormitory.manage")) notFound();
  const { room: r, now, reserved, past } = await getRoom(ctx, roomId).catch(missing);
  const base = `/w/${slug}/dormitories`;
  const usable = !r.archived && !r.dormitory_archived;
  const list = (title: string, none: string, rows: StayRow[]) => (
    <Card>
      <CardHeader title={t(title)} />
      {rows.length ? <StayList rows={rows} slug={slug} t={t} locale={locale} showRoom={false} /> : <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t(none)}</p>}
    </Card>
  );
  return (
    <>
      <PageHeader
        title={r.name}
        description={[r.dormitory_name, r.floor].filter(Boolean).join(" · ")}
        back={{ href: `${base}/${r.dormitory_id}`, label: r.dormitory_name }}
        actions={
          usable ? (
            <LinkButton href={`${base}/assign?dormitory=${r.dormitory_id}&room=${r.id}`}>
              <UserPlus aria-hidden className="h-4 w-4" />
              {t("dormitories.tabs.assign")}
            </LinkButton>
          ) : undefined
        }
      />
      <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-ink tabular-nums">
        {!usable && <Badge icon={Archive}>{t("dormitories.filter.archived")}</Badge>}
        <FreeBadge b={r} t={t} />
        {bedText(t, r)}
      </p>
      <div className="space-y-5">
        {list("dormitories.room.now", "dormitories.room.nowNone", now)}
        {list("dormitories.room.reserved", "dormitories.room.reservedNone", reserved)}
        {list("dormitories.room.past", "dormitories.room.pastNone", past)}
        {usable && (
          <Card>
            <CardHeader title={t("dormitories.room.edit")} />
            <div className="p-4 sm:p-5">
              <RoomForm slug={slug} dormitoryId={r.dormitory_id} room={{ id: r.id, name: r.name, floor: r.floor, beds: r.beds }} />
            </div>
          </Card>
        )}
        {!r.dormitory_archived && (
          <ActionButton action={archiveRoomAction} hidden={{ slug, id: r.id, archived: r.archived ? "0" : "1" }} variant="ghost" size="md" confirm={r.archived ? undefined : t("dormitories.room.archiveConfirm")}>
            <Archive aria-hidden className="h-4 w-4" />
            {t(r.archived ? "dormitories.room.restore" : "dormitories.room.archive")}
          </ActionButton>
        )}
      </div>
    </>
  );
}
