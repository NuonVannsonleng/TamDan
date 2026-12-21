"use client";
import { Printer } from "lucide-react";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";

export function PrintButton() {
  const t = useT();
  return (
    <button type="button" className={buttonClass("secondary")} onClick={() => window.print()}>
      <Printer aria-hidden className="h-4 w-4" />
      {t("reports.actions.print")}
    </button>
  );
}
