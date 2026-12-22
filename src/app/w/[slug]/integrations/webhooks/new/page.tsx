import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { CreateEndpointForm } from "../../client";
import { IntegrationsOff, SendingNote } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.hooks.new") };
}

export default async function NewEndpointPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "integrations.manage")) notFound();
  if (!moduleEnabled(ctx, "integrations")) return <IntegrationsOff title={t("integrations.hooks.new")} t={t} />;
  return (
    <>
      <PageHeader title={t("integrations.hooks.new")} description={t("integrations.hooks.newIntro")} back={{ href: `/w/${slug}/integrations`, label: t("integrations.back") }} />
      <SendingNote t={t} />
      <Card className="max-w-4xl p-4 sm:p-5">
        <CreateEndpointForm slug={slug} requestKey={randomUUID()} />
      </Card>
    </>
  );
}
