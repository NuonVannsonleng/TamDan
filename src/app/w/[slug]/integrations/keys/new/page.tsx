import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { maxExpiry } from "@/server/services/integrations";
import { addDays } from "@/lib/dates";
import { CreateKeyForm } from "../../client";
import { IntegrationsOff } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.keys.new") };
}

export default async function NewKeyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "integrations.manage")) notFound();
  if (!moduleEnabled(ctx, "integrations")) return <IntegrationsOff title={t("integrations.keys.new")} t={t} />;
  return (
    <>
      <PageHeader title={t("integrations.keys.new")} description={t("integrations.keys.newIntro")} back={{ href: `/w/${slug}/integrations`, label: t("integrations.back") }} />
      <Card className="max-w-2xl p-4 sm:p-5">
        <CreateKeyForm slug={slug} requestKey={randomUUID()} today={ctx.today} max={maxExpiry(ctx.today)} suggested={addDays(ctx.today, 90)} />
      </Card>
    </>
  );
}
