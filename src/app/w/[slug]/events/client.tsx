"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Search, Users, WifiOff, X } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField, inputClass, useFormState } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { useT } from "@/components/i18n";
import { Alert, buttonClass, cx } from "@/components/ui";
import { ROLES } from "@/lib/permissions";
import { hhmm } from "@/lib/dates";
import type { EventDetail, Placed, eventAudienceOptions } from "@/server/services/events";
import { findParticipantAction, markAttendanceAction, previewEventAudienceAction, registerPersonAction, saveEventAction, type AudienceInput } from "./actions";

type Options = Awaited<ReturnType<typeof eventAudienceOptions>>;

// ───────────── Event form ─────────────

/** Create or change an event. Saving never publishes: that is a separate step with a recipient count. */
export function EventForm({ slug, event, requestKey, options, timeZone }: { slug: string; event?: EventDetail; requestKey?: string; options: Options; timeZone: string }) {
  const t = useT();
  const [key] = useState(requestKey);
  const [registration, setRegistration] = useState<string>(event?.registration ?? "none");
  const m = event?.manage;
  const campuses = options.campuses.map((c) => ({ value: c.id, label: c.name }));
  // An archived campus stays selectable on the event that already uses it.
  if (m?.campus_id && !campuses.some((c) => c.value === m.campus_id)) campuses.push({ value: m.campus_id, label: event?.campus_name ?? "" });
  return (
    <ActionForm action={saveEventAction} redirectTo={(d) => `/w/${slug}/events/${(d as { id: string }).id}`} className="space-y-6">
      <input type="hidden" name="slug" value={slug} />
      {key && <input type="hidden" name="requestKey" value={key} />}
      {event && <input type="hidden" name="eventId" value={event.id} />}
      {m && <input type="hidden" name="version" value={m.version} />}

      <div className="space-y-4">
        <TextField name="title" label={t("events.form.title")} required maxLength={160} defaultValue={event?.title} />
        <TextareaField name="description" label={t("events.form.description")} hint={t("events.form.descriptionHint")} maxLength={5000} rows={5} defaultValue={event?.description ?? ""} />
      </div>

      <fieldset className="min-w-0">
        <legend className="text-base font-semibold text-ink">{t("events.when")}</legend>
        <p className="mb-3 text-sm text-ink-muted">{t("events.form.whenHint", { zone: timeZone })}</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField name="startDate" type="date" label={t("events.form.startDate")} required defaultValue={event?.start_date} />
          <TextField name="startTime" type="time" label={t("events.form.startTime")} defaultValue={hhmm(event?.start_time)} />
          <TextField
            name="endDate"
            type="date"
            label={t("events.form.endDate")}
            hint={t("events.form.endDateHint")}
            defaultValue={event && event.end_date !== event.start_date ? event.end_date : ""}
          />
          <TextField name="endTime" type="time" label={t("events.form.endTime")} defaultValue={hhmm(event?.end_time)} />
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-3 text-base font-semibold text-ink">{t("events.where")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="location" label={t("events.form.location")} maxLength={200} defaultValue={event?.location ?? ""} />
          <SelectField
            name="campusId"
            label={t("label.campus")}
            hint={t(options.wholeInstitution ? "events.form.campusHint" : "events.form.campusHintScoped")}
            required={!options.wholeInstitution}
            placeholder={options.wholeInstitution ? t("common.wholeInstitution") : campuses.length > 1 ? t("events.form.chooseCampus") : undefined}
            options={campuses}
            defaultValue={m?.campus_id ?? undefined}
          />
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-3 text-base font-semibold text-ink">{t("events.reg.title")}</legend>
        <RadioRow name="registration" value="none" checked={registration === "none"} onChange={setRegistration} label={t("events.form.regNone")} hint={t("events.form.regNoneHint")} />
        <RadioRow name="registration" value="open" checked={registration === "open"} onChange={setRegistration} label={t("events.form.regOpen")} hint={t("events.form.regOpenHint")} />
        <FieldProblem name="registration" />
        {registration === "open" && (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <TextField
              name="capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              step={1}
              label={t("events.form.capacity")}
              hint={m?.counts.registered ? t("events.form.capacityRegistered", { n: m.counts.registered }) : t("events.form.capacityHint")}
              defaultValue={event?.capacity ?? ""}
            />
            <TextField name="closesOn" type="date" label={t("events.form.closesOn")} hint={t("events.form.closesOnHint")} defaultValue={event?.registration_closes_on ?? ""} />
          </div>
        )}
      </fieldset>

      <AudiencePicker slug={slug} options={options} initial={m?.audience} />

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton>{t(event ? "common.save" : "events.form.saveDraft")}</SubmitButton>
        {!event && <p className="text-sm text-ink-muted">{t("events.form.draftHint")}</p>}
      </div>
    </ActionForm>
  );
}

function RadioRow({ name, value, checked, onChange, label, hint }: { name: string; value: string; checked: boolean; onChange: (v: string) => void; label: string; hint: string }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-start gap-3 py-1">
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        aria-describedby={`${id}-h`}
        className="mt-1 h-5 w-5 shrink-0 accent-brand-700"
      />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        <p id={`${id}-h`} className="text-xs text-ink-muted">
          {hint}
        </p>
      </div>
    </div>
  );
}

function FieldProblem({ name }: { name: string }) {
  const { fields } = useFormState();
  const error = Object.entries(fields).find(([k]) => k === name || k.startsWith(`${name}.`))?.[1];
  return error ? (
    <p role="alert" className="mt-2 text-sm text-danger">
      {error}
    </p>
  ) : null;
}

// ───────────── Audience ─────────────

type Count = { state: "loading" } | { state: "ok"; n: number } | { state: "error" };

/** Same choices and rules as announcements: classes before campuses, roles narrow, empty means everyone. */
function AudiencePicker({ slug, options, initial }: { slug: string; options: Options; initial?: AudienceInput }) {
  const t = useT();
  const ids = useId();
  const [campusIds, setCampusIds] = useState<string[]>(initial?.campusIds ?? []);
  const [sectionIds, setSectionIds] = useState<string[]>(initial?.sectionIds ?? []);
  const [roles, setRoles] = useState<string[]>(initial?.roles ?? []);
  const [query, setQuery] = useState("");
  const [count, setCount] = useState<Count>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const value = JSON.stringify({ campusIds, sectionIds, roles });

  // Live recipient count (debounced; stale answers are ignored).
  useEffect(() => {
    const my = ++seq.current;
    const timer = setTimeout(async () => {
      setCount({ state: "loading" });
      try {
        const res = await previewEventAudienceAction(slug, JSON.parse(value) as AudienceInput);
        if (my === seq.current) setCount(res.ok ? { state: "ok", n: res.data.count } : { state: "error" });
      } catch {
        if (my === seq.current) setCount({ state: "error" });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [slug, value, tick]);

  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const q = query.trim().toLowerCase();
  const detail = (s: Options["sections"][number]) => [s.course_name, options.campuses.length > 1 ? s.campus_name : null].filter(Boolean).join(" · ");
  const shown = q ? options.sections.filter((s) => `${s.name} ${detail(s)}`.toLowerCase().includes(q)) : options.sections;
  const nameOf = (id: string) => options.sections.find((s) => s.id === id)?.name ?? t("events.audience.endedClass");

  return (
    <section aria-labelledby={`${ids}-h`} className="rounded-lg border border-line bg-surface p-3 sm:p-4">
      <input type="hidden" name="audience" value={value} />
      <h2 id={`${ids}-h`} className="text-base font-semibold text-ink">
        {t("events.audience.title")}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{t("comms.ann.audienceHelp")}</p>
      <FieldProblem name="audience" />
      <FieldProblem name="sectionIds" />
      <div className="mt-4 grid gap-5 lg:grid-cols-3">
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
                    className="inline-flex min-h-10 items-center gap-1 rounded-full border border-brand-100 bg-brand-50 px-3 text-xs font-medium text-brand-800 hover:bg-brand-100"
                    aria-label={`${t("common.remove")}: ${nameOf(id)}`}
                  >
                    {nameOf(id)}
                    <X aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {options.sections.length === 0 ? (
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
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  placeholder={t("comms.ann.sectionSearchPlaceholder")}
                  className={cx(inputClass, "pl-9")}
                />
              </div>
              <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-line bg-white">
                {shown.length === 0 ? (
                  <p className="px-3 py-3 text-sm text-ink-muted">{t("comms.ann.noSectionsMatch")}</p>
                ) : (
                  shown.map((s) => <CheckRow key={s.id} checked={sectionIds.includes(s.id)} onChange={() => toggle(sectionIds, setSectionIds, s.id)} label={s.name} detail={detail(s)} />)
                )}
              </div>
            </>
          )}
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium text-ink">{t("comms.ann.campuses")}</legend>
          <p className="mb-2 text-xs text-ink-muted">{t("comms.ann.campusesHint")}</p>
          {sectionIds.length > 0 && campusIds.length > 0 && (
            <p className="mb-2 flex items-start gap-1.5 text-xs text-warn">
              <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t("comms.ann.campusesIgnored")}
            </p>
          )}
          <div className="rounded-lg border border-line bg-white">
            {options.campuses.map((c) => (
              <CheckRow key={c.id} checked={campusIds.includes(c.id)} onChange={() => toggle(campusIds, setCampusIds, c.id)} label={c.name} />
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium text-ink">{t("comms.ann.roles")}</legend>
          <p className="mb-2 text-xs text-ink-muted">{t("comms.ann.rolesHint")}</p>
          <div className="rounded-lg border border-line bg-white">
            {ROLES.map((r) => (
              <CheckRow key={r} checked={roles.includes(r)} onChange={() => toggle(roles, setRoles, r)} label={t(`role.${r}`)} />
            ))}
          </div>
        </fieldset>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-white px-4 py-3 text-sm" aria-live="polite" aria-atomic="true">
        <span className="font-medium text-ink">{t("comms.ann.recipientsLabel")}:</span>
        {count.state === "loading" && (
          <span className="inline-flex items-center gap-2 text-ink-muted">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            {t("comms.ann.counting")}
          </span>
        )}
        {count.state === "error" && (
          <span className="inline-flex flex-wrap items-center gap-2 text-danger">
            <AlertTriangle aria-hidden className="h-4 w-4" />
            {t("comms.ann.countError")}
            <button type="button" className={buttonClass("secondary")} onClick={() => setTick((x) => x + 1)}>
              {t("common.retry")}
            </button>
          </span>
        )}
        {count.state === "ok" && (
          <span className={cx("inline-flex items-center gap-2", count.n === 0 && "text-warn")}>
            {count.n === 0 ? <AlertTriangle aria-hidden className="h-4 w-4" /> : <Users aria-hidden className="h-4 w-4 text-brand-700" />}
            {count.n === 0 ? t("events.audience.nobody") : t("events.audience.count", { count: count.n })}
          </span>
        )}
      </div>
    </section>
  );
}

function CheckRow({ checked, onChange, label, detail }: { checked: boolean; onChange: () => void; label: string; detail?: string }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-line px-3 py-2 last:border-b-0 hover:bg-surface-2">
      <input id={id} type="checkbox" checked={checked} onChange={onChange} className="h-5 w-5 shrink-0 accent-brand-700" />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm text-ink">
        <span className="block break-words">{label}</span>
        {detail && <span className="block break-words text-xs text-ink-muted">{detail}</span>}
      </label>
    </div>
  );
}

// ───────────── Participants ─────────────

export function AddParticipant({ slug, eventId }: { slug: string; eventId: string }) {
  const t = useT();
  const [done, setDone] = useState<(Placed & { n: number }) | null>(null);
  return (
    <ActionForm action={registerPersonAction} onSuccess={(d) => setDone((x) => ({ ...(d as Placed), n: (x?.n ?? 0) + 1 }))} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="eventId" value={eventId} />
      {done && (
        <Alert key={`a${done.n}`} tone={done.status === "waitlisted" ? "warning" : "success"}>
          {t(`events.participants.${done.already ? "already" : "added"}.${done.status}`)}
        </Alert>
      )}
      {/* A new key after each success clears the picker for the next person. */}
      <PersonPicker key={`p${done?.n ?? 0}`} name="personId" label={t("events.participants.person")} search={(q) => findParticipantAction(slug, q)} />
      <SubmitButton>{t("events.reg.register")}</SubmitButton>
    </ActionForm>
  );
}

interface Row {
  id: string;
  name: string;
  sub: string;
  attended: boolean | null;
}
const CHOICES = [
  ["came", true],
  ["absent", false],
  ["unrecorded", null],
] as const;

/** Mark who came. Only changed rows are sent, so two people marking at once don't undo each other. */
export function AttendanceEditor({ slug, eventId, rows }: { slug: string; eventId: string; rows: Row[] }) {
  const t = useT();
  const router = useRouter();
  const [marks, setMarks] = useState<Record<string, boolean | null>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ offline: boolean; text: string } | null>(null);
  const valueOf = (r: Row) => (r.id in marks ? marks[r.id] : r.attended);
  const changed = rows.filter((r) => valueOf(r) !== r.attended);
  const rest = rows.filter((r) => valueOf(r) === null);
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await markAttendanceAction(
        slug,
        eventId,
        changed.map((r) => ({ registrationId: r.id, attended: valueOf(r) })),
      );
      if (res.ok) router.refresh();
      else setMessage({ offline: false, text: res.error.message });
    } catch {
      setMessage({ offline: true, text: t("common.connectionLost") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {rest.length > 0 && (
        <div className="border-b border-line px-4 py-3 sm:px-5">
          <button
            type="button"
            disabled={busy}
            className={buttonClass("secondary")}
            onClick={() => setMarks((m) => ({ ...m, ...Object.fromEntries(rest.map((r) => [r.id, true])) }))}
          >
            {t("events.attendance.markRest", { n: rest.length })}
          </button>
        </div>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="px-4 py-3 sm:px-5">
            <fieldset className="min-w-0" disabled={busy}>
              <legend className="sr-only">{r.name}</legend>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p aria-hidden className="break-words font-medium text-ink">
                    {r.name}
                  </p>
                  <p className="break-words text-xs text-ink-muted">{r.sub}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CHOICES.map(([k, v]) => (
                    <Choice key={k} name={`a-${r.id}`} checked={valueOf(r) === v} onChange={() => setMarks((m) => ({ ...m, [r.id]: v }))}>
                      {t(`events.attendance.${k}`)}
                    </Choice>
                  ))}
                </div>
              </div>
            </fieldset>
          </li>
        ))}
      </ul>
      <div className="sticky bottom-16 z-10 flex flex-wrap items-center gap-3 border-t border-line bg-white px-4 py-3 sm:px-5 lg:bottom-0">
        <button type="button" onClick={save} disabled={busy || !dirty} className={buttonClass("primary")}>
          {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("events.attendance.save")}
        </button>
        <p className="text-sm text-ink-muted" aria-live="polite">
          {dirty ? t("events.attendance.unsaved", { n: changed.length }) : t("events.attendance.allSaved")}
        </p>
        {message && (
          <p role="alert" className={cx("flex w-full items-start gap-2 text-sm", message.offline ? "text-warn" : "text-danger")}>
            {message.offline && <WifiOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}

function Choice({ name, checked, onChange, children }: { name: string; checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label
      className={cx(
        "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm",
        checked ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink",
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="h-4 w-4 accent-brand-700" />
      {children}
    </label>
  );
}
