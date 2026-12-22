import { getT } from "@/server/i18n";
import { RouteFormPage } from "../../form-page";

export async function generateMetadata() {
  return { title: (await getT())("transport.route.edit") };
}

export default async function EditRoutePage({ params }: { params: Promise<{ slug: string; routeId: string }> }) {
  const { slug, routeId } = await params;
  return <RouteFormPage slug={slug} routeId={routeId} />;
}
