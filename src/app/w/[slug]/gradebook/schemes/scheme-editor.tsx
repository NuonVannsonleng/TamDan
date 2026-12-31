"use client";
// Create or edit a grading scheme: name, pass percentage and bands (label, minimum %, optional
// grade points, passing). The server validates the bands again (shared bandProblems rules).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import { saveSchemeAction } from "../actions";

interface BandDraft {
  key: number;
  label: string;
  minPercent: string;
  gradePoints: string;
  isPassing: boolean;
}

let seq = 0;
const blank = (): BandDraft => ({ key: ++seq, label: "", minPercent: "", gradePoints: "", isPassing: true });

export function SchemeEditor({
  slug,
  scheme,
  onDone,
}: {
  slug: string;
  scheme?: { id: string; name: string; passPercent: number; isDefault: boolean; bands: { label: string; minPercent: number; gradePoints: number | null; isPassing: boolean }[] };
  onDone?: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState(scheme?.name ?? "");
  const [pass, setPass] = useState(String(scheme?.passPercent ?? 50));
  const [isDefault, setIsDefault] = useState(scheme?.isDefault ?? false);
  const [bands, setBands] = useState<BandDraft[]>(
    scheme?.bands.length
      ? scheme.bands.map((b) => ({ key: ++seq, label: b.label, minPercent: String(b.minPercent), gradePoints: b.gradePoints === null ? "" : String(b.gradePoints), isPassing: b.isPassing }))
      : [blank()],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string> } | null>(null);
  const [ok, setOk] = useState(false);
  const idp = scheme?.id ?? "new";

  const update = (key: number, patch: Partial<BandDraft>) => setBands((bs) => bs.map((b) => (b.key === key ? { ...b, ...patch } : b)));

  const save = async () => {
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      const res = await saveSchemeAction(slug, scheme?.id ?? null, {
        name,
        passPercent: pass,
        isDefault,
        bands: bands
          .filter((b) => b.label.trim() || b.minPercent.trim())
          .map((b) => ({ label: b.label, minPercent: b.minPercent, gradePoints: b.gradePoints, isPassing: b.isPassing })),
      });
      if (!res.ok) {
        setError({ message: res.error.message, fields: res.error.fields });
        return;
      }
      setOk(true);
      if (!scheme) {
        setName("");
        setBands([blank()]);
      }
      onDone?.();
      router.refresh();
    } catch {
      setError({ message: t("common.connectionLost") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <Alert tone="error" title={error.message}>
          {error.fields && Object.values(error.fields).filter((v) => v !== error.message).join(" ")}
        </Alert>
      )}
      {ok && <Alert tone="success">{t("gradebook.schemes.saved")}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idp}-name`} className="mb-1 block text-sm font-medium">
            {t("gradebook.schemes.name")}
            <span className="text-danger" aria-hidden>
              {" "}
              *
            </span>
          </label>
          <input id={`${idp}-name`} className={inputClass} value={name} maxLength={100} onChange={(e) => setName(e.currentTarget.value)} aria-invalid={!!error?.fields?.name} />
        </div>
        <div>
          <label htmlFor={`${idp}-pass`} className="mb-1 block text-sm font-medium">
            {t("gradebook.schemes.passPercent")}
          </label>
          <input id={`${idp}-pass`} className={inputClass} inputMode="decimal" value={pass} onChange={(e) => setPass(e.currentTarget.value)} aria-describedby={`${idp}-pass-hint`} />
          <p id={`${idp}-pass-hint`} className="mt-1 text-xs text-ink-muted">
            {t("gradebook.schemes.passHint")}
          </p>
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t("gradebook.schemes.bands")}</legend>
        <p className="mb-2 text-xs text-ink-muted">{t("gradebook.schemes.bandsHint")}</p>
        <ul className="space-y-2">
          {bands.map((b, i) => (
            <li key={b.key} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
              <div>
                <label htmlFor={`${idp}-l-${b.key}`} className="mb-1 block text-xs text-ink-muted">
                  {t("gradebook.schemes.bandLabel", { n: i + 1 })}
                </label>
                <input id={`${idp}-l-${b.key}`} className={inputClass} maxLength={40} value={b.label} onChange={(e) => update(b.key, { label: e.currentTarget.value })} />
              </div>
              <div>
                <label htmlFor={`${idp}-m-${b.key}`} className="mb-1 block text-xs text-ink-muted">
                  {t("gradebook.schemes.minPercent")}
                </label>
                <input id={`${idp}-m-${b.key}`} className={inputClass} inputMode="decimal" value={b.minPercent} onChange={(e) => update(b.key, { minPercent: e.currentTarget.value })} />
              </div>
              <div>
                <label htmlFor={`${idp}-p-${b.key}`} className="mb-1 block text-xs text-ink-muted">
                  {t("gradebook.schemes.gradePoints")}
                </label>
                <input id={`${idp}-p-${b.key}`} className={inputClass} inputMode="decimal" value={b.gradePoints} onChange={(e) => update(b.key, { gradePoints: e.currentTarget.value })} />
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={b.isPassing} onChange={(e) => update(b.key, { isPassing: e.currentTarget.checked })} />
                {t("gradebook.schemes.passing")}
              </label>
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                aria-label={t("gradebook.schemes.removeBand", { n: i + 1 })}
                onClick={() => setBands((bs) => (bs.length > 1 ? bs.filter((x) => x.key !== b.key) : [blank()]))}
              >
                <Trash2 aria-hidden className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => setBands((bs) => [...bs, blank()])}>
          <Plus aria-hidden className="h-4 w-4" />
          {t("gradebook.schemes.addBand")}
        </Button>
      </fieldset>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={isDefault} onChange={(e) => setIsDefault(e.currentTarget.checked)} disabled={scheme?.isDefault} />
        {t("gradebook.schemes.makeDefault")}
      </label>

      <Button onClick={save} disabled={busy}>
        {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
        {scheme ? t("gradebook.schemes.save") : t("gradebook.schemes.create")}
      </Button>
    </div>
  );
}
