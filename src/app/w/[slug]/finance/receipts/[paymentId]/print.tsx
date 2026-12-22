"use client";
import { Printer } from "lucide-react";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";

/** Prints on whatever paper the page is set up for (A4 or a receipt roll). */
export function PrintReceipt() {
  const t = useT();
  return (
    <button type="button" className={buttonClass("primary")} onClick={() => window.print()}>
      <Printer aria-hidden className="h-4 w-4" />
      {t("payments.receipt.print")}
    </button>
  );
}
