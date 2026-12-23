"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound } from "lucide-react";
import { ActionButton, ActionForm, SubmitButton, TextField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";
import { API_SCOPES, WEBHOOK_EVENT_GROUPS } from "@/lib/integrations";
import { createEndpointAction, createFeedAction, createKeyAction, endpointStatusAction, retryAction, revokeKeyAction, testEventAction, turnOffFeedAction, updateEndpointAction } from "./actions";

/** A key, secret or address right after it was made. It is gone when the person leaves the page. */
function ShowOnce({ title, value, lost, children }: { title: string; value: string; lost: string; children: ReactNode }) {
  const t = useT();
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [copy, setCopy] = useState<"no" | "yes" | "failed">("no");
  useEffect(() => box.current?.focus(), []);
  return (
    <section ref={box} tabIndex={-1} aria-labelledby="once-title" className="space-y-3 rounded-lg border-2 border-brand-700 bg-brand-50 p-4 outline-none">
      <h2 id="once-title" className="flex items-center gap-2 font-semibold text-ink">
        <KeyRound aria-hidden className="h-5 w-5 shrink-0 text-brand-700" />
        {title}
      </h2>
      <p className="text-sm font-medium text-ink">{t("integrations.once.warning")}</p>
      <textarea
        ref={field}
        readOnly
        rows={3}
        value={value}
        aria-labelledby="once-title"
        spellCheck={false}
        onFocus={(e) => e.target.select()}
        className="block w-full resize-none break-all rounded-lg border border-line bg-white p-3 font-mono text-sm text-ink"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={buttonClass("primary")}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopy("yes");
            } catch {
              field.current?.focus();
              setCopy("failed");
            }
          }}
        >
          {copy === "yes" ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
          {copy === "yes" ? t("common.copied") : t("integrations.once.copy")}
        </button>
        {children}
      </div>
      <p aria-live="polite" className="text-sm text-danger">
        {copy === "failed" && t("integrations.once.copyFailed")}
      </p>
      <p className="text-sm text-ink-muted">{lost}</p>
    </section>
  );
}

function Checks({ name, legend, options, chosen }: { name: string; legend: string; options: { value: string; label: string; hint?: string }[]; chosen?: string[] }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-medium text-ink">{legend}</legend>
      <div className="rounded-lg border border-line bg-white">
        {options.map((o) => (
          <label key={o.value} className="flex min-h-11 cursor-pointer items-start gap-3 border-b border-line px-3 py-2.5 text-sm text-ink last:border-b-0 hover:bg-surface-2">
            <input type="checkbox" name={name} value={o.value} defaultChecked={chosen?.includes(o.value)} className="h-5 w-5 shrink-0 accent-brand-700" />
            <span className="min-w-0 flex-1 break-words">
              {o.label}
              {o.hint && <span className="block text-xs text-ink-muted">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FieldError({ name }: { name: string }) {
  const { fields } = useFormState();
  return fields[name] ? (
    <p role="alert" className="text-sm text-danger">
      {fields[name]}
    </p>
  ) : null;
}

/** `requestKey` is made once per opened page: a repeated request can't make a second key. */
export function CreateKeyForm({ slug, requestKey, today, max, suggested }: { slug: string; requestKey: string; today: string; max: string; suggested: string }) {
  const t = useT();
  const [request] = useState(requestKey);
  const [key, setKey] = useState<string | null>(null);
  if (key)
    return (
      <ShowOnce title={t("integrations.once.keyTitle")} value={key} lost={t("integrations.once.keyLost")}>
        <Link href={`/w/${slug}/integrations`} className={buttonClass("secondary")}>
          {t("integrations.once.done")}
        </Link>
      </ShowOnce>
    );
  return (
    <ActionForm action={createKeyAction} refresh={false} onSuccess={(d) => setKey((d as { key: string }).key)} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={request} />
      <TextField name="name" label={t("integrations.keys.name")} hint={t("integrations.keys.nameHint")} required maxLength={80} autoComplete="off" />
      <div className="space-y-1">
        <Checks name="scopes" legend={t("integrations.keys.scopes")} options={API_SCOPES.map((s) => ({ value: s, label: t(`integrations.scope.${s}`), hint: t(`integrations.scopeHint.${s}`) }))} />
        <FieldError name="scopes" />
      </div>
      <TextField name="expiresOn" type="date" label={t("integrations.keys.expiresOn")} hint={t("integrations.keys.expiresHint")} required min={today} max={max} defaultValue={suggested} className="sm:max-w-xs" />
      <SubmitButton>{t("integrations.keys.create")}</SubmitButton>
    </ActionForm>
  );
}

export function RevokeKeyButton({ slug, keyId }: { slug: string; keyId: string }) {
  const t = useT();
  return (
    <ActionButton action={revokeKeyAction} hidden={{ slug, keyId }} confirm={t("integrations.keys.revokeConfirm")} size="md" always>
      {t("integrations.keys.revoke")}
    </ActionButton>
  );
}

function EventChecks({ chosen }: { chosen?: string[] }) {
  const t = useT();
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-ink">{t("integrations.hooks.events")}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {Object.entries(WEBHOOK_EVENT_GROUPS).map(([group, types]) => (
          <Checks key={group} name="eventTypes" legend={t(`integrations.eventGroup.${group}`)} chosen={chosen} options={types.map((x) => ({ value: x, label: t(`integrations.event.${x}`), hint: x }))} />
        ))}
      </div>
      <FieldError name="eventTypes" />
    </div>
  );
}

export function CreateEndpointForm({ slug, requestKey }: { slug: string; requestKey: string }) {
  const t = useT();
  const [request] = useState(requestKey);
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);
  if (made)
    return (
      <ShowOnce title={t("integrations.once.secretTitle")} value={made.secret} lost={t("integrations.once.secretLost")}>
        <Link href={`/w/${slug}/integrations/webhooks/${made.id}`} className={buttonClass("secondary")}>
          {t("integrations.once.done")}
        </Link>
      </ShowOnce>
    );
  return (
    <ActionForm action={createEndpointAction} refresh={false} onSuccess={(d) => setMade(d as { id: string; secret: string })} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={request} />
      <TextField name="name" label={t("integrations.hooks.name")} hint={t("integrations.hooks.nameHint")} required maxLength={80} autoComplete="off" />
      <TextField name="url" type="url" inputMode="url" label={t("integrations.hooks.url")} hint={t("integrations.hooks.urlHint")} required maxLength={500} placeholder="https://" autoComplete="off" spellCheck={false} />
      <EventChecks />
      <SubmitButton>{t("integrations.hooks.create")}</SubmitButton>
    </ActionForm>
  );
}

export function EditEndpointForm({ slug, endpoint }: { slug: string; endpoint: { id: string; name: string; event_types: string[] } }) {
  const t = useT();
  return (
    <ActionForm action={updateEndpointAction} successMessage={t("common.saved")} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="endpointId" value={endpoint.id} />
      <TextField name="name" label={t("integrations.hooks.name")} hint={t("integrations.hooks.nameHint")} required maxLength={80} defaultValue={endpoint.name} autoComplete="off" />
      <EventChecks chosen={endpoint.event_types} />
      <SubmitButton>{t("integrations.hooks.save")}</SubmitButton>
      <p className="text-sm text-ink-muted">{t("integrations.hooks.newSecret")}</p>
    </ActionForm>
  );
}

export function EndpointButtons({ slug, id, status, requestKey }: { slug: string; id: string; status: "active" | "paused"; requestKey: string }) {
  const t = useT();
  const hidden = { slug, endpointId: id };
  return (
    <div className="flex flex-wrap items-start gap-2">
      {status === "active" ? (
        <>
          {/* A new key after each refresh: pressing again on the same page sends no second event. */}
          <ActionButton action={testEventAction} hidden={{ ...hidden, requestKey }} size="md" successMessage={t("integrations.hooks.testSent")}>
            {t("integrations.hooks.test")}
          </ActionButton>
          <ActionButton action={endpointStatusAction} hidden={{ ...hidden, status: "paused" }} size="md" always>
            {t("integrations.hooks.pause")}
          </ActionButton>
        </>
      ) : (
        <ActionButton action={endpointStatusAction} hidden={{ ...hidden, status: "active" }} size="md" variant="primary">
          {t("integrations.hooks.resume")}
        </ActionButton>
      )}
      <ActionButton action={endpointStatusAction} hidden={{ ...hidden, status: "removed" }} confirm={t("integrations.hooks.removeConfirm")} size="md" always>
        {t("integrations.hooks.remove")}
      </ActionButton>
    </div>
  );
}

export function RetryButton({ slug, endpointId, deliveryId }: { slug: string; endpointId: string; deliveryId?: string }) {
  const t = useT();
  const [queued, setQueued] = useState<number | null>(null);
  return (
    <div>
      <ActionForm action={retryAction} onSuccess={(d) => setQueued((d as { queued: number }).queued)}>
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="endpointId" value={endpointId} />
        {deliveryId && <input type="hidden" name="deliveryId" value={deliveryId} />}
        <SubmitButton variant="secondary" size="sm" className="min-h-10">
          {t(deliveryId ? "integrations.delivery.retry" : "integrations.delivery.retryAll")}
        </SubmitButton>
      </ActionForm>
      <p aria-live="polite" className="text-sm text-ink-muted">
        {queued !== null && t("integrations.delivery.retried", { n: queued })}
      </p>
    </div>
  );
}

/** The person's own calendar address: create, replace, turn off. */
export function FeedPanel({ slug, active, requestKey }: { slug: string; active: boolean; requestKey: string }) {
  const t = useT();
  const router = useRouter();
  const [url, setUrl] = useState<string | null>(null);
  if (url)
    return (
      <ShowOnce title={t("integrations.once.urlTitle")} value={url} lost={t("integrations.once.urlLost")}>
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={() => {
            setUrl(null);
            router.refresh();
          }}
        >
          {t("integrations.once.done")}
        </button>
      </ShowOnce>
    );
  const show = (d: unknown) => setUrl((d as { url: string }).url);
  return (
    <div className="flex flex-wrap items-start gap-2">
      <ActionForm action={createFeedAction} confirm={active ? t("integrations.calendar.replaceConfirm") : undefined} onSuccess={show}>
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="requestKey" value={requestKey} />
        <input type="hidden" name="replace" value={String(active)} />
        <SubmitButton variant={active ? "secondary" : "primary"}>{t(active ? "integrations.calendar.replace" : "integrations.calendar.create")}</SubmitButton>
      </ActionForm>
      {active && (
        <ActionButton action={turnOffFeedAction} hidden={{ slug }} confirm={t("integrations.calendar.turnOffConfirm")} size="md" always>
          {t("integrations.calendar.turnOff")}
        </ActionButton>
      )}
    </div>
  );
}
