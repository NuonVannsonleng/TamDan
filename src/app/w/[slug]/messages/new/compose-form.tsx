"use client";
// Write → check how many will be reached and why others won't → send once. The request key is made
// once per opened form, so a retry after a lost response returns the first message.
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Mail, Search, Send, Smartphone, WifiOff } from "lucide-react";
import { useT } from "@/components/i18n";
import { inputClass } from "@/components/form";
import { Alert, buttonClass, cx } from "@/components/ui";
import type { SendPreview } from "@/server/services/messaging";
import type { Channel } from "@/server/services/messaging-core";
import { newRequestKey } from "../../registration/reasons";
import { previewSendAction, sendBroadcastAction } from "../actions";

interface Option {
  id: string;
  name: string;
  detail?: string;
}
interface Props {
  slug: string;
  campuses: Option[];
  sections: Option[];
  roles: string[];
  limits: { subject: number; email: number; phone: number };
  offered: Channel[];
}

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function ComposeForm({ slug, campuses, sections, roles, limits, offered }: Props) {
  const t = useT();
  const router = useRouter();
  const ids = useId();
  const [key] = useState<string>(newRequestKey);
  const [channels, setChannels] = useState<string[]>(["email"]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [campusIds, setCampusIds] = useState<string[]>([]);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const previewRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (preview) previewRef.current?.focus();
  }, [preview]);

  const max = channels.includes("message") ? limits.phone : limits.email;
  const length = body.trim().normalize("NFC").length;
  const input = { channels, audience: { campusIds, sectionIds, roles: roleIds } };

  const check = async () => {
    const f: Record<string, string> = {};
    if (!channels.length) f.channels = t("messaging.error.chooseChannel");
    if (!subject.trim()) f.subject = t("v.required");
    if (!length) f.body = t("v.required");
    else if (length > max) f.body = t(channels.includes("message") ? "messaging.error.tooLongPhone" : "messaging.error.tooLong");
    setFields(f);
    setError(null);
    const first = ["channels", "subject", "body"].find((k) => f[k]);
    if (first) return document.getElementById(`${ids}-${first}`)?.focus();
    setBusy(true);
    try {
      const r = await previewSendAction(slug, input);
      if (r.ok) setPreview(r.data);
      else {
        setFields(r.error.fields ?? {});
        setError(r.error.message);
      }
    } catch {
      setError(t("messaging.compose.failed"));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    setOffline(false);
    try {
      const r = await sendBroadcastAction(slug, { ...input, subject, body, requestKey: key });
      if (r.ok) {
        router.push(`/w/${slug}/messages/${r.data.id}`);
        return;
      }
      setFields(r.error.fields ?? {});
      setError(r.error.message);
      setPreview(null);
    } catch {
      // Not known whether it was saved. Trying again with the same key can't send twice.
      setOffline(true);
    }
    setBusy(false);
  };

  const fieldError = (k: string) =>
    fields[k] && (
      <p id={`${ids}-${k}-error`} className="mt-1 text-sm text-danger">
        {fields[k]}
      </p>
    );
  const q = query.trim().toLowerCase();
  const shown = q ? sections.filter((s) => `${s.name} ${s.detail ?? ""}`.toLowerCase().includes(q)) : sections;
  const group = (label: string, options: Option[], chosen: string[], set: (v: string[]) => void, search?: boolean) => (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-medium text-ink">
        {label}
        {chosen.length > 0 && <span className="ml-2 text-xs font-normal text-ink-muted">{t("messaging.compose.selected", { n: chosen.length })}</span>}
      </legend>
      {search && (
        <div className="relative mb-2">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t("messaging.compose.searchSections")} placeholder={t("messaging.compose.searchSections")} className={cx(inputClass, "pl-9")} />
        </div>
      )}
      <div className="max-h-64 overflow-y-auto rounded-lg border border-line bg-card">
        {options.length === 0 && <p className="px-3 py-3 text-sm text-ink-muted">{t("messaging.compose.noSections")}</p>}
        {options.map((o) => (
          <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line px-3 py-2 text-sm text-ink last:border-b-0 hover:bg-surface-2">
            <input type="checkbox" checked={chosen.includes(o.id)} onChange={() => set(toggled(chosen, o.id))} className="h-5 w-5 shrink-0 accent-brand-700" />
            <span className="min-w-0 flex-1 break-words">
              {o.name}
              {o.detail && <span className="block text-xs text-ink-muted">{o.detail}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
  const audienceError = Object.entries(fields).find(([k]) => k.startsWith("audience") || k === "sectionIds")?.[1];

  return (
    <div className="space-y-5">
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset disabled={!!preview || busy} className="min-w-0 space-y-5">
        <fieldset id={`${ids}-channels`} tabIndex={-1} aria-describedby={fields.channels ? `${ids}-channels-error` : undefined} className="min-w-0 outline-none">
          <legend className="mb-2 text-sm font-medium text-ink">{t("messaging.compose.channels")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {offered.map((c) => {
              const Icon = c === "email" ? Mail : c === "telegram" ? Send : Smartphone;
              return (
                <label key={c} className={cx("flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm", channels.includes(c) ? "border-brand-700 bg-brand-50" : "border-line bg-card hover:bg-surface")}>
                  <input type="checkbox" checked={channels.includes(c)} onChange={() => setChannels(toggled(channels, c))} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-medium text-ink">
                      <Icon aria-hidden className="h-4 w-4" />
                      {t(`messaging.channel.${c}`)}
                    </span>
                    <span className="block text-ink-muted">{t(`messaging.compose.${c}Hint`, { n: limits.phone })}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {fieldError("channels")}
        </fieldset>
        <div>
          <label htmlFor={`${ids}-subject`} className="mb-1 block text-sm font-medium text-ink">
            {t("messaging.compose.subject")}
          </label>
          <input
            id={`${ids}-subject`}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={limits.subject}
            required
            aria-invalid={!!fields.subject}
            aria-describedby={fields.subject ? `${ids}-subject-error` : undefined}
            className={inputClass}
          />
          {fieldError("subject")}
        </div>
        <div>
          <label htmlFor={`${ids}-body`} className="mb-1 block text-sm font-medium text-ink">
            {t("messaging.compose.body")}
          </label>
          <textarea
            id={`${ids}-body`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            required
            aria-invalid={!!fields.body || length > max}
            aria-describedby={cx(fields.body && `${ids}-body-error`, `${ids}-body-hint`)}
            className={cx(inputClass, "min-h-32")}
          />
          {fieldError("body")}
          <div id={`${ids}-body-hint`} className="mt-1 space-y-0.5 text-xs text-ink-muted">
            <p className={length > max ? "font-medium text-danger" : undefined}>
              {t("messaging.compose.count", { n: length, max })}
              {length > max && ` · ${t("messaging.compose.tooLong", { n: length - max })}`}
            </p>
            {channels.includes("message") && <p>{t("messaging.compose.limitPhone", { max: limits.phone })}</p>}
            <p>
              {t("messaging.compose.bodyHint")} {t("messaging.compose.footer")}
            </p>
          </div>
        </div>
        <section aria-labelledby={`${ids}-aud`} className="rounded-lg border border-line bg-surface p-3 sm:p-4">
          <h2 id={`${ids}-aud`} className="text-sm font-semibold text-ink">
            {t("messaging.compose.audience")}
          </h2>
          <p className="mb-4 mt-1 text-sm text-ink-muted">{t("messaging.compose.audienceHint")}</p>
          {audienceError && <p className="mb-3 text-sm text-danger">{audienceError}</p>}
          <div className="grid gap-5 lg:grid-cols-3">
            {sections.length > 0 && group(t("messaging.compose.sections"), shown, sectionIds, setSectionIds, true)}
            {group(t("messaging.compose.campuses"), campuses, campusIds, setCampusIds)}
            {group(
              t("messaging.compose.roles"),
              roles.map((r) => ({ id: r, name: t(`role.${r}`) })),
              roleIds,
              setRoleIds,
            )}
          </div>
        </section>
      </fieldset>

      {!preview && (
        <button type="button" className={buttonClass("primary", "md", "w-full sm:w-auto")} onClick={check} disabled={busy}>
          {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("messaging.compose.preview")}
        </button>
      )}
      {preview && (
        <section aria-labelledby={`${ids}-check`} className="space-y-4 rounded-lg border border-brand-100 bg-brand-50 p-4">
          <h2 id={`${ids}-check`} ref={previewRef} tabIndex={-1} className="text-base font-semibold text-ink outline-none">
            {t("messaging.compose.previewTitle")}
          </h2>
          <p className="text-sm text-ink">
            {t("messaging.compose.people", { n: preview.people })}. <span className="text-ink-muted">{t("messaging.compose.peopleHint")}</span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {preview.channels.map((c) => (
              <div key={c.channel} className="min-w-0 rounded-lg border border-line bg-card p-3 text-sm">
                <h3 className="font-semibold text-ink">{t(`messaging.channel.${c.channel}`)}</h3>
                <p className="mt-1 text-ink">{t("messaging.compose.reach", { n: c.reachable })}</p>
                {c.skipped > 0 && <p className="mt-1 text-ink-muted">{t("messaging.compose.notReach", { n: c.skipped })}</p>}
                <ul className="list-disc pl-5 text-ink-muted">
                  {c.reasons.map((r) => (
                    <li key={r.reason} className="break-words">
                      {t(`messaging.reason.${r.reason}`)}: {r.count}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {preview.channels.every((c) => c.reachable === 0) ? <Alert tone="warning">{t("messaging.compose.nobody")}</Alert> : <p className="text-sm text-ink-muted">{t("messaging.compose.confirmHint")}</p>}
          {offline && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
              <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
              {t("common.connectionLost")}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {preview.channels.some((c) => c.reachable > 0) && (
              <button type="button" className={buttonClass("primary")} onClick={send} disabled={busy}>
                {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}
                {offline ? t("common.retry") : t("messaging.compose.confirm")}
              </button>
            )}
            <button type="button" className={buttonClass("secondary")} onClick={() => setPreview(null)} disabled={busy}>
              {t("messaging.compose.back")}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
