"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";
import { BASIC_MODULES, defaultModules, type InstitutionType } from "@/lib/templates";

/** Ticks the module boxes of the form around it. Nothing changes before the form is saved. */
export function ModulePresets({ type }: { type: InstitutionType }) {
  const t = useT();
  const [said, setSaid] = useState<"basics" | "usual" | null>(null);
  const tick = (form: HTMLFormElement | null, which: "basics" | "usual") => {
    const usual = defaultModules(type);
    for (const box of form?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name^="module."]') ?? []) {
      const m = box.name.slice("module.".length) as keyof typeof usual;
      if (!box.disabled) box.checked = which === "basics" ? BASIC_MODULES.includes(m) : usual[m];
    }
    setSaid(which);
  };
  return (
    <div className="mb-4">
      <div className="flex flex-wrap gap-2">
        {(["basics", "usual"] as const).map((w) => (
          <button key={w} type="button" className={buttonClass("secondary")} onClick={(e) => tick(e.currentTarget.form, w)}>
            {t(`setup.${w}`)}
          </button>
        ))}
      </div>
      <p role="status" className="mt-2 text-sm text-ink-muted">
        {t(said ? `setup.${said}Ticked` : "setup.basicsHint")}
      </p>
    </div>
  );
}
