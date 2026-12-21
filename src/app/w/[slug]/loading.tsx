import { getT } from "@/server/i18n";

export default async function Loading() {
  const t = await getT();
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-4">
      <div className="h-7 w-48 rounded bg-surface-2" />
      <div className="h-32 rounded-xl bg-surface-2" />
      <div className="h-64 rounded-xl bg-surface-2" />
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
