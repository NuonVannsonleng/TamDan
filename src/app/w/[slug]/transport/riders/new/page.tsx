import { notFound } from "next/navigation";
import { Bus } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { placeOptions } from "@/server/services/transport";
import { TransportOff, firstParam, type SearchParams } from "../../parts";
import { AssignForm } from "../forms";

export async function generateMetadata() {
  return { title: (await getT())("transport.rider.assignTitle") };
}

export default async function AssignPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const wanted = firstParam((await searchParams).route);
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const title = t("transport.rider.assignTitle");
  if (!moduleEnabled(ctx, "transport")) return <TransportOff t={t} title={title} />;
  if (!can(ctx, "transport.manage")) notFound();
  const routes = await placeOptions(ctx);
  const base = `/w/${slug}/transport`;
  return (
    <>
      <PageHeader title={title} back={{ href: `${base}/riders`, label: t("transport.rider.title") }} />
      <Card className="max-w-2xl">
        {routes.length === 0 ? (
          <EmptyState icon={Bus} title={t("transport.rider.noRoutes")} body={t("transport.rider.noRoutesBody")} actions={<LinkButton href={`${base}/routes/new`}>{t("transport.route.new")}</LinkButton>} />
        ) : (
          <div className="p-4 sm:p-5">
            <AssignForm slug={slug} routes={routes} routeId={routes.find((r) => r.id === wanted)?.id ?? (routes.length === 1 ? routes[0].id : "")} today={ctx.today} />
          </div>
        )}
      </Card>
    </>
  );
}
