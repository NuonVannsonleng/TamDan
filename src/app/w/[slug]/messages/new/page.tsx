import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listSections } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { EMAIL_MAX, PHONE_MAX, SUBJECT_MAX } from "@/server/services/messaging";
import { channelsOf } from "@/server/services/messaging-core";
import { ROLES } from "@/lib/permissions";
import { MessagingOff, SimulatedNote } from "../parts";
import { ComposeForm } from "./compose-form";

export async function generateMetadata() {
  return { title: (await getT())("messaging.compose.title") };
}

export default async function NewMessagePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "messaging")) return <MessagingOff title={t("messaging.compose.title")} t={t} />;
  if (!can(ctx, "messaging.manage")) notFound();
  // Offer only what the sender may write to; the server checks again.
  const [campuses, sections] = await Promise.all([listCampuses(ctx), can(ctx, "academics.view") ? listSections(ctx) : []]);
  return (
    <>
      <PageHeader title={t("messaging.compose.title")} description={t("messaging.compose.intro")} back={{ href: `/w/${slug}/messages`, label: t("messaging.title") }} />
      <SimulatedNote t={t} demo={ctx.institution.is_demo} />
      <Card className="p-4 sm:p-5">
        <ComposeForm
          slug={slug}
          offered={channelsOf(ctx.institution)}
          campuses={campuses.filter((c) => inCampusScope(ctx, "messaging.manage", c.id)).map((c) => ({ id: c.id, name: c.name }))}
          sections={sections.filter((s) => inCampusScope(ctx, "messaging.manage", s.campus_id)).map((s) => ({ id: s.id, name: s.name, detail: campuses.length > 1 ? s.campus_name : undefined }))}
          roles={[...ROLES]}
          limits={{ subject: SUBJECT_MAX, email: EMAIL_MAX, phone: PHONE_MAX }}
        />
      </Card>
    </>
  );
}
