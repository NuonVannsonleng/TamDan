import { SearchX } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { EmptyState, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";

export default async function NotFound() {
  const t = await getT();
  return (
    <PublicShell>
      <EmptyState as="h1" icon={SearchX} title={t("error.pageNotFound")} body={t("error.pageNotFoundBody")} actions={<LinkButton href="/home">{t("error.goHome")}</LinkButton>} />
    </PublicShell>
  );
}
