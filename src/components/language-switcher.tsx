"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { setLocaleAction } from "@/app/(public)/actions";
import { useLocale, useT } from "./i18n";
import { cx } from "./ui";

export function LanguageSwitcher({ dark }: { dark?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className={cx("inline-flex items-center gap-1.5 text-sm", dark ? "text-white/90" : "text-ink-muted")}>
      <Languages aria-hidden className="h-4 w-4" />
      <span className="sr-only">{t("common.language")}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => {
          const v = e.target.value as "en" | "km";
          start(async () => {
            await setLocaleAction(v);
            router.refresh();
          });
        }}
        className={cx(
          "min-h-9 rounded-md border px-2 py-1 text-sm",
          dark ? "border-white/20 bg-navy-800 text-white" : "border-line bg-white text-ink",
        )}
      >
        <option value="en">English</option>
        <option value="km">ខ្មែរ</option>
      </select>
    </label>
  );
}
