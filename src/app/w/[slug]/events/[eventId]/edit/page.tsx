import { notFound } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { eventAudienceOptions } from "@/server/services/events";
import { EventForm } from "../../client";
import { loadEvent } from "../../load";
import { EventsOff } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("events.edit") };
}

export default async function EditEventPage({ params }: { params: Promise<{ slug: string; eventId: string }> }) {
  const { slug, eventId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "events")) return <EventsOff t={t} />;
  if (!can(ctx, "events.manage")) notFound();
  const e = await loadEvent(ctx, eventId);
  if (!e.manage || e.status === "cancelled" || (e.status === "published" && e.over)) notFound();
  return (
    <>
      <PageHeader title={t("events.edit")} description={e.title} back={{ href: `/w/${slug}/events/${e.id}`, label: t("events.backToEvent") }} />
      {e.status === "published" && (
        <Alert tone="info" className="mb-4">
          {t(e.registration === "open" ? "events.form.noticeRegistered" : "events.form.noticeAudience")}
        </Alert>
      )}
      <Card className="p-4 sm:p-5">
        <EventForm slug={slug} event={e} options={await eventAudienceOptions(ctx)} timeZone={ctx.institution.timezone} />
      </Card>
    </>
  );
}
