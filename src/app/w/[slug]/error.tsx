"use client";
import { useT } from "@/components/i18n";
import { Alert, Button } from "@/components/ui";

export default function WorkspaceError({ reset }: { error: Error; reset: () => void }) {
  const t = useT();
  return (
    <div className="mx-auto max-w-lg py-10">
      <Alert tone="error" title={t("error.boundaryTitle")}>
        {t("error.boundaryBody")}
      </Alert>
      <Button className="mt-4" onClick={reset}>
        {t("common.retry")}
      </Button>
    </div>
  );
}
