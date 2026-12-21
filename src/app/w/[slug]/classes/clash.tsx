"use client";
// Overlap handling for schedule forms. The server refuses room/teacher overlaps and returns them in
// error.data.clashes; we list them and offer "Save anyway", which resubmits the same form with force.
import { useCallback, useState, type MouseEvent } from "react";
import { AlertTriangle, DoorOpen, UserRound, Users } from "lucide-react";
import type { ActionResult } from "@/server/errors";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";

export interface ClashView {
  kind: "room" | "teacher" | "student";
  sectionId?: string;
  sectionName: string;
  weekday: number;
  start: string;
  end: string;
  date?: string | null;
}

type Action = (fd: FormData) => Promise<ActionResult<unknown>>;

/** Wrap a server action so blocking clashes (conflict errors) are captured for display. */
export function useClashAction(action: Action) {
  const [clashes, setClashes] = useState<ClashView[] | null>(null);
  const wrapped = useCallback(
    async (fd: FormData) => {
      const r = await action(fd);
      if (!r.ok && Array.isArray(r.error.data?.clashes)) setClashes(r.error.data.clashes as ClashView[]);
      else setClashes(null);
      return r;
    },
    [action],
  );
  return { action: wrapped, clashes, clear: () => setClashes(null) };
}

export function ClashList({ clashes, tone = "warn" }: { clashes: ClashView[]; tone?: "warn" | "info" }) {
  const t = useT();
  const icon = { room: DoorOpen, teacher: UserRound, student: Users } as const;
  return (
    <ul className={tone === "warn" ? "space-y-1.5 text-sm text-ink" : "space-y-1 text-sm"}>
      {clashes.map((c, i) => {
        const Icon = icon[c.kind] ?? AlertTriangle;
        return (
          <li key={i} className="flex items-start gap-2">
            <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong className="font-medium">{t(`academics.clash.${c.kind}`)}</strong>
              {": "}
              {c.sectionName} · {c.date ? c.date : t(`weekday.${c.weekday}`)} {c.start.slice(0, 5)}–{c.end.slice(0, 5)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Rendered inside an ActionForm that contains <input type="hidden" name="force" />. */
export function ClashPanel({ clashes }: { clashes: ClashView[] | null }) {
  const t = useT();
  if (!clashes?.length) return null;
  const force = (e: MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    const input = form?.elements.namedItem("force") as HTMLInputElement | null;
    if (!form || !input) return;
    input.value = "true";
    form.requestSubmit(); // FormData is captured synchronously in the submit handler
    input.value = "";
  };
  return (
    <div role="alert" className="mt-3 rounded-lg border border-warn/30 bg-warn-50 p-3">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-warn">
        <AlertTriangle aria-hidden className="h-4 w-4" />
        {t("academics.clash.title")}
      </p>
      <ClashList clashes={clashes} />
      <p className="mt-2 text-xs text-ink-muted">{t("academics.clash.hint")}</p>
      <button type="button" onClick={force} className={buttonClass("secondary", "sm", "mt-2")}>
        {t("academics.clash.saveAnyway")}
      </button>
    </div>
  );
}

/** Non-blocking student overlaps returned on success. */
export function StudentWarnings({ clashes }: { clashes: ClashView[] }) {
  const t = useT();
  if (!clashes.length) return null;
  return (
    <div role="status" className="mt-3 rounded-lg border border-navy-100 bg-info-50 p-3 text-navy-900">
      <p className="mb-1 text-sm font-semibold">{t("academics.clash.studentTitle")}</p>
      <ClashList clashes={clashes} tone="info" />
    </div>
  );
}
