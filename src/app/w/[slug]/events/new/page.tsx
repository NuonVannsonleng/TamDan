import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { eventAudienceOptions } from "@/server/services/events";
import { EventForm } from "../client";
import { EventsOff } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("events.new") };
}

export default async function NewEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "events")) return <EventsOff t={t} />;
  if (!can(ctx, "events.manage")) notFound();
  return (
    <>
      <PageHeader title={t("events.new")} description={t("events.form.newIntro")} back={{ href: `/w/${slug}/events`, label: t("events.title") }} />
      <Card className="p-4 sm:p-5">
        <EventForm slug={slug} requestKey={randomUUID()} options={await eventAudienceOptions(ctx)} timeZone={ctx.institution.timezone} />
      </Card>
    </>
  );
}
