"use client";
// Compose → live recipient count → confirm "Publish to N people?" → publish once.
// The publish key is generated once per compose session, so a retry after a lost response
// returns the same announcement instead of sending it twice.
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Search, Send, Users, WifiOff, X } from "lucide-react";
import { useT } from "@/components/i18n";
import { inputClass } from "@/components/form";
import { Alert, buttonClass, cx } from "@/components/ui";
import { previewAudienceAction, publishAnnouncementAction, type AudienceInput } from "./actions";
import { PhotoPicker, type PickedPhoto } from "./photo-picker";

interface Option {
  id: string;
  name: string;
  detail?: string;
}

type Count = { state: "loading" } | { state: "ok"; n: number } | { state: "error" };
type Step = "edit" | "confirm" | "done";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function ComposeAnnouncement({ slug, campuses, sections, roles }: { slug: string; campuses: Option[]; sections: Option[]; roles: string[] }) {
  const t = useT();
  const router = useRouter();
  const ids = useId();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [campusIds, setCampusIds] = useState<string[]>([]);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [publishKey, setPublishKey] = useState<string>(newKey);
  const [count, setCount] = useState<Count>({ state: "loading" });
  const [retryTick, setRetryTick] = useState(0);
  const [step, setStep] = useState<Step>("edit");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<number | null>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  const audience: AudienceInput = { campusIds, sectionIds, roles: roleIds };
  const audienceKey = JSON.stringify(audience);

  // Live recipient count (debounced; stale responses are ignored).
  useEffect(() => {
    const my = ++seq.current;
    setCount({ state: "loading" });
    const timer = setTimeout(async () => {
      try {
        const res = await previewAudienceAction(slug, JSON.parse(audienceKey) as AudienceInput);
        if (my !== seq.current) return;
        setCount(res.ok ? { state: "ok", n: res.data.count } : { state: "error" });
      } catch {
        if (my === seq.current) setCount({ state: "error" });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [slug, audienceKey, retryTick]);

  useEffect(() => {
    if (step === "confirm") confirmRef.current?.focus();
    if (step === "done") doneRef.current?.focus();
  }, [step]);

  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const review = () => {
    const f: Record<string, string> = {};
    if (!title.trim()) f.title = t("v.required");
    if (!body.trim()) f.body = t("v.required");
    setFields(f);
    setError(null);
    if (Object.keys(f).length) {
      document.getElementById(`${ids}-${f.title ? "title" : "body"}`)?.focus();
      return;
    }
    if (count.state !== "ok" || count.n === 0) return;
    setOffline(false);
    setStep("confirm");
  };

  const publish = async () => {
    setBusy(true);
    setError(null);
    setOffline(false);
    try {
      const files = new FormData();
      for (const p of photos) {
        files.append("photo", p.blob, "photo.jpg");
        files.append("alt", p.alt);
      }
      const res = await publishAnnouncementAction(slug, { title, body, audience, publishKey }, files);
      if (!res.ok) {
        setFields(res.error.fields ?? {});
        setError(res.error.message);
        setStep("edit");
        return;
      }
      setPublished(res.data.recipients);
      setStep("done");
      router.refresh();
    } catch {
      // The response was lost: we do not know whether it was saved. Retrying is safe (same key).
      setOffline(true);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setTitle("");
    setBody("");
    setCampusIds([]);
    setSectionIds([]);
    setRoleIds([]);
    setQuery("");
    for (const p of photos) URL.revokeObjectURL(p.url);
    setPhotos([]);
    setFields({});
    setError(null);
    setOffline(false);
    setPublished(null);
    setPublishKey(newKey());
    setStep("edit");
  };

  const q = query.trim().toLowerCase();
  const filteredSections = q ? sections.filter((s) => `${s.name} ${s.detail ?? ""}`.toLowerCase().includes(q)) : sections;
  const nameOf = (list: Option[], id: string) => list.find((x) => x.id === id)?.name ?? id;
  const n = count.state === "ok" ? count.n : null;

  if (step === "done" && published !== null) {
    return (
      <div ref={doneRef} tabIndex={-1} className="space-y-4 outline-none">
        <Alert tone="success" title={published === 1 ? t("comms.ann.publishedOne") : t("comms.ann.published", { count: published })} />
        <button type="button" className={buttonClass("primary")} onClick={reset}>
          {t("comms.ann.writeAnother")}
        </button>
      </div>
    );
  }

  const fieldError = (k: string) =>
    fields[k] ? (
      <p id={`${ids}-${k}-error`} className="mt-1 text-sm text-danger">
        {fields[k]}
      </p>
    ) : null;

  const audienceError = Object.entries(fields).find(([k]) => k.startsWith("audience"))?.[1];

  return (
    <div className="space-y-5">
      {error && <Alert tone="error">{error}</Alert>}

      <fieldset disabled={step === "confirm"} className="min-w-0 space-y-5">
        <div>
          <label htmlFor={`${ids}-title`} className="mb-1 block text-sm font-medium text-ink">
            {t("comms.ann.fieldTitle")}
            <span className="text-danger" aria-hidden>
              {" "}
              *
            </span>
          </label>
          <input
            id={`${ids}-title`}
            value={title}
            maxLength={160}
            required
            aria-invalid={!!fields.title}
            aria-describedby={fields.title ? `${ids}-title-error` : undefined}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
          />
          {fieldError("title")}
        </div>
        <div>
          <label htmlFor={`${ids}-body`} className="mb-1 block text-sm font-medium text-ink">
            {t("comms.ann.fieldBody")}
            <span className="text-danger" aria-hidden>
              {" "}
              *
            </span>
          </label>
          <textarea
            id={`${ids}-body`}
            value={body}
            maxLength={5000}
            rows={6}
            required
            aria-invalid={!!fields.body}
            aria-describedby={fields.body ? `${ids}-body-error` : `${ids}-body-hint`}
            onChange={(e) => setBody(e.target.value)}
            className={cx(inputClass, "min-h-32")}
          />
          {fields.body ? (
            fieldError("body")
          ) : (
            <p id={`${ids}-body-hint`} className="mt-1 text-xs text-ink-muted">
              {t("comms.ann.bodyHint")}
            </p>
          )}
        </div>
        <PhotoPicker photos={photos} onChange={setPhotos} error={fields.photos} />

        <section aria-labelledby={`${ids}-aud`} className="rounded-lg border border-line bg-surface p-3 sm:p-4">
          <h3 id={`${ids}-aud`} className="text-sm font-semibold text-ink">
            {t("comms.ann.audience")}
          </h3>
          <p className="mt-1 text-sm text-ink-muted">{t("comms.ann.audienceHelp")}</p>
          {audienceError && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {audienceError}
            </p>
          )}

          <div className="mt-4 grid gap-5 lg:grid-cols-3">
            {/* Classes */}
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium text-ink">
                {t("comms.ann.sections")}
                {sectionIds.length > 0 && <span className="ml-2 text-xs font-normal text-ink-muted">{t("comms.ann.selectedCount", { count: sectionIds.length })}</span>}
              </legend>
              <p className="mb-2 text-xs text-ink-muted">{t("comms.ann.sectionsHint")}</p>
              {sectionIds.length > 0 && (
                <ul className="mb-2 flex flex-wrap gap-1.5">
                  {sectionIds.map((id) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => toggle(sectionIds, setSectionIds, id)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full border border-brand-100 bg-brand-50 px-3 text-xs font-medium text-brand-800 hover:bg-brand-100"
                        aria-label={`${t("common.remove")}: ${nameOf(sections, id)}`}
                      >
                        {nameOf(sections, id)}
                        <X aria-hidden className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {sections.length === 0 ? (
                <p className="text-sm text-ink-muted">{t("comms.ann.noSections")}</p>
              ) : (
                <>
                  <label htmlFor={`${ids}-q`} className="sr-only">
                    {t("comms.ann.sectionSearch")}
                  </label>
                  <div className="relative">
                    <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <input
                      id={`${ids}-q`}
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("comms.ann.sectionSearchPlaceholder")}
                      className={cx(inputClass, "pl-9")}
                    />
                  </div>
                  <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-line bg-card">
                    {filteredSections.length === 0 ? (
                      <p className="px-3 py-3 text-sm text-ink-muted">{t("comms.ann.noSectionsMatch")}</p>
                    ) : (
                      filteredSections.map((s) => (
                        <CheckRow key={s.id} checked={sectionIds.includes(s.id)} onChange={() => toggle(sectionIds, setSectionIds, s.id)} label={s.name} detail={s.detail} />
                      ))
                    )}
                  </div>
                </>
              )}
            </fieldset>

            {/* Campuses */}
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium text-ink">{t("comms.ann.campuses")}</legend>
              <p className="mb-2 text-xs text-ink-muted">{t("comms.ann.campusesHint")}</p>
              {sectionIds.length > 0 && campusIds.length > 0 && (
                <p className="mb-2 flex items-start gap-1.5 text-xs text-warn">
                  <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {t("comms.ann.campusesIgnored")}
                </p>
              )}
              <div className="rounded-lg border border-line bg-card">
                {campuses.map((c) => (
                  <CheckRow key={c.id} checked={campusIds.includes(c.id)} onChange={() => toggle(campusIds, setCampusIds, c.id)} label={c.name} />
                ))}
              </div>
            </fieldset>

            {/* Roles */}
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium text-ink">{t("comms.ann.roles")}</legend>
              <p className="mb-2 text-xs text-ink-muted">{t("comms.ann.rolesHint")}</p>
              <div className="rounded-lg border border-line bg-card">
                {roles.map((r) => (
                  <CheckRow key={r} checked={roleIds.includes(r)} onChange={() => toggle(roleIds, setRoleIds, r)} label={t(`role.${r}`)} />
                ))}
              </div>
            </fieldset>
          </div>

          {/* Live recipient count */}
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-card px-4 py-3" aria-live="polite" aria-atomic="true">
            <span className="text-sm font-medium text-ink">{t("comms.ann.recipientsLabel")}:</span>
            {count.state === "loading" && (
              <span className="inline-flex items-center gap-2 text-sm text-ink-muted">
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                {t("comms.ann.counting")}
              </span>
            )}
            {count.state === "error" && (
              <span className="inline-flex flex-wrap items-center gap-2 text-sm text-danger">
                <AlertTriangle aria-hidden className="h-4 w-4" />
                {t("comms.ann.countError")}
                <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setRetryTick((x) => x + 1)}>
                  {t("common.retry")}
                </button>
              </span>
            )}
            {n !== null && n > 0 && (
              <span className="inline-flex items-center gap-2 text-sm text-ink">
                <Users aria-hidden className="h-4 w-4 text-brand-700" />
                {n === 1 ? t("comms.ann.recipientsOne") : t("comms.ann.recipients", { count: n })}
              </span>
            )}
            {n === 0 && (
              <span className="inline-flex items-center gap-2 text-sm text-warn">
                <AlertTriangle aria-hidden className="h-4 w-4" />
                {t("comms.ann.noRecipients")}
              </span>
            )}
          </div>
        </section>
      </fieldset>

      {step === "edit" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass("primary")} onClick={review} disabled={count.state !== "ok" || n === 0}>
            {t("comms.ann.review")}
          </button>
        </div>
      )}

      {step === "confirm" && n !== null && (
        <div role="alertdialog" aria-labelledby={`${ids}-confirm`} aria-describedby={`${ids}-confirm-body`} className="rounded-lg border border-brand-100 bg-brand-50 p-4">
          <h3 id={`${ids}-confirm`} ref={confirmRef} tabIndex={-1} className="text-base font-semibold text-ink outline-none">
            {n === 1 ? t("comms.ann.confirmTitleOne") : t("comms.ann.confirmTitle", { count: n })}
          </h3>
          <p id={`${ids}-confirm-body`} className="mt-1 text-sm text-ink-muted">
            {t("comms.ann.confirmBody")}
          </p>
          <p className="mt-2 break-words text-sm font-medium text-ink">“{title.trim()}”</p>
          {photos.length > 0 && <p className="text-sm text-ink-muted">{photos.length === 1 ? t("feed.withPhoto") : t("feed.withPhotos", { count: photos.length })}</p>}
          {offline && (
            <div role="alert" className="mt-3 flex items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
              <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
              {t("common.connectionLost")}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={buttonClass("primary")} onClick={publish} disabled={busy}>
              {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}
              {offline ? t("common.retry") : t("comms.ann.publish")}
            </button>
            <button type="button" className={buttonClass("secondary")} onClick={() => setStep("edit")} disabled={busy}>
              {t("comms.ann.backToEdit")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CheckRow({ checked, onChange, label, detail }: { checked: boolean; onChange: () => void; label: string; detail?: string }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-line px-3 py-2 last:border-b-0 hover:bg-surface-2">
      <input id={id} type="checkbox" checked={checked} onChange={onChange} className="h-5 w-5 shrink-0 accent-brand-700" />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm text-ink">
        <span className="block break-words">{label}</span>
        {detail && <span className="block text-xs text-ink-muted">{detail}</span>}
      </label>
    </div>
  );
}
