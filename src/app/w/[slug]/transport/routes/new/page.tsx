import { getT } from "@/server/i18n";
import { RouteFormPage } from "../form-page";

export async function generateMetadata() {
  return { title: (await getT())("transport.route.newTitle") };
}

export default async function NewRoutePage({ params }: { params: Promise<{ slug: string }> }) {
  return <RouteFormPage slug={(await params).slug} />;
}
