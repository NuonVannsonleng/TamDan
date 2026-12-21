import { EmptyState, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";

export default async function NotFound() {
  const t = await getT();
  return <EmptyState title={t("error.pageNotFound")} body={t("error.pageNotFoundBody")} actions={<LinkButton href="/home">{t("error.goHome")}</LinkButton>} />;
}
