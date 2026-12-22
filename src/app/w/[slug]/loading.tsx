import { getT } from "@/server/i18n";

export default async function Loading() {
  const t = await getT();
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <div className="skeleton h-7 w-48 rounded" />
      <div className="skeleton h-32 rounded-xl" />
      <div className="skeleton h-64 rounded-xl" />
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
