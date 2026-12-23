"use client";
import { useId, useState, useTransition } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { ActionResult } from "@/server/errors";
import { buttonClass, cx } from "./ui";
import { inputClass, useFormState } from "./form";
import { useT } from "./i18n";

export interface PersonOption {
  person_id: string;
  display_name: string;
  local_name: string | null;
  number: string;
  detail: string | null;
}

/**
 * Find a person by name or number and pick one. Use inside ActionForm: the chosen id is submitted as
 * `name`. `search` is a server action that checks permission itself.
 */
export function PersonPicker({
  name,
  label,
  hint,
  search,
  initial = null,
  onPick,
}: {
  name: string;
  label: string;
  hint?: string;
  search: (q: string) => Promise<ActionResult<PersonOption[]>>;
  initial?: PersonOption | null;
  onPick?: (p: PersonOption | null) => void;
}) {
  const t = useT();
  const id = useId();
  const { fields } = useFormState();
  const [picked, setPicked] = useState<PersonOption | null>(initial);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<PersonOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fieldError = fields[name];
  const choose = (p: PersonOption | null) => {
    setPicked(p);
    setRows(null);
    setQ("");
    onPick?.(p);
  };
  const run = () =>
    start(async () => {
      setError(null);
      try {
        const r = await search(q);
        if (r.ok) setRows(r.data);
        else setError(r.error.message);
      } catch {
        setError(t("picker.offline"));
      }
    });
  const line = (p: PersonOption) => (
    <span className="min-w-0">
      <span className="block break-words font-medium text-ink">
        {p.display_name}
        {p.local_name && p.local_name !== p.display_name ? ` · ${p.local_name}` : ""}
      </span>
      <span className="block break-words text-xs text-ink-muted">{[p.number, p.detail].filter(Boolean).join(" · ")}</span>
    </span>
  );
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <input type="hidden" name={name} value={picked?.person_id ?? ""} />
      {picked ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-sm">
          {line(picked)}
          <button type="button" id={id} onClick={() => choose(null)} className={buttonClass("secondary", "sm")}>
            <X aria-hidden className="h-4 w-4" />
            {t("picker.change")}
          </button>
        </div>
      ) : (
        <>
          <div className="flex gap-2">
            <input
              id={id}
              type="search"
              autoComplete="off"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (q.trim().length >= 2) run();
              }}
              aria-invalid={!!fieldError}
              aria-describedby={`${id}-hint`}
              className={cx(inputClass, "min-w-0 flex-1")}
            />
            <button type="button" onClick={run} disabled={pending || q.trim().length < 2} className={buttonClass("secondary")}>
              {pending ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Search aria-hidden className="h-4 w-4" />}
              {t("picker.find")}
            </button>
          </div>
          <p id={`${id}-hint`} className={cx("mt-1 text-xs", fieldError ? "text-danger" : "text-ink-muted")}>
            {fieldError ?? hint ?? t("picker.hint")}
          </p>
          <div aria-live="polite">
            {error && <p className="mt-2 text-sm text-danger">{error}</p>}
            {rows && rows.length === 0 && <p className="mt-2 text-sm text-ink-muted">{t("picker.none")}</p>}
            {rows && rows.length > 0 && (
              <ul aria-label={t("picker.results")} className="mt-2 divide-y divide-line rounded-lg border border-line bg-white">
                {rows.map((p) => (
                  <li key={p.person_id}>
                    <button type="button" onClick={() => choose(p)} className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm hover:bg-surface-2">
                      {line(p)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
