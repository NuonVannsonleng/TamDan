"use client";
import { CloudAlert } from "lucide-react";
import { useT } from "@/components/i18n";
import { Button, EmptyState } from "@/components/ui";

export default function WorkspaceError({ reset }: { error: Error; reset: () => void }) {
  const t = useT();
  return (
    <div role="alert">
      <EmptyState as="h1" icon={CloudAlert} title={t("error.boundaryTitle")} body={t("error.boundaryBody")} actions={<Button onClick={reset}>{t("common.retry")}</Button>} />
    </div>
  );
}
