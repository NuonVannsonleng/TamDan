import { Search } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import type { TFn } from "@/lib/i18n";

export function CheckForm({ t }: { t: TFn }) {
  return (
    <form method="get" action="/certificate" className="space-y-3">
      <div>
        <label htmlFor="cert-code" className="mb-1 block text-sm font-medium text-ink">
          {t("certificates.check.code")}
        </label>
        <input
          id="cert-code"
          name="code"
          required
          maxLength={80}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          aria-describedby="cert-code-hint"
          className={inputClass}
        />
        <p id="cert-code-hint" className="mt-1 text-xs text-ink-muted">
          {t("certificates.check.codeHint")}
        </p>
      </div>
      <button type="submit" className={buttonClass("primary", "md", "w-full")}>
        <Search aria-hidden className="h-4 w-4" />
        {t("certificates.check.action")}
      </button>
    </form>
  );
}
