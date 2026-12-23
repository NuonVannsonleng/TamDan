"use client";
import { useState } from "react";
import { Loader2, Search, UserPlus } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert, Badge, buttonClass } from "@/components/ui";
import { WeekdayPicker } from "../section-form";
import { ClashPanel, StudentWarnings, useClashAction, type ClashView } from "../clash";
import {
  addMeetingsAction,
  addOneOffAction,
  assignTeacherAction,
  cancelSessionAction,
  enrollStudentsAction,
  searchStudentsAction,
  updateSectionAction,
  type StudentPick,
} from "../actions";

type Room = { id: string; name: string };

export function AssignTeacherForm({ slug, sectionId, educators, educatorLabel, today }: { slug: string; sectionId: string; educators: { person_id: string; name: string; job_title: string }[]; educatorLabel: string; today: string }) {
  const t = useT();
  const { action, clashes } = useClashAction(assignTeacherAction);
  return (
    <ActionForm action={action} resetOnSuccess successMessage={t("academics.teachers.assigned")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="force" defaultValue="" />
      <SelectField name="personId" label={educatorLabel} required placeholder="—" options={educators.map((e) => ({ value: e.person_id, label: `${e.name} · ${e.job_title}` }))} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField
          name="role"
          label={t("academics.teachers.role")}
          defaultValue="lead"
          options={[
            { value: "lead", label: t("academics.teachers.lead") },
            { value: "assistant", label: t("academics.teachers.assistant") },
          ]}
        />
        <TextField name="startDate" type="date" label={t("academics.teachers.from")} defaultValue={today} />
      </div>
      <ClashPanel clashes={clashes} />
      <SubmitButton size="sm">{t("academics.teachers.assign")}</SubmitButton>
    </ActionForm>
  );
}

export function AddMeetingForm({ slug, sectionId, rooms, workingDays }: { slug: string; sectionId: string; rooms: Room[]; workingDays: number[] }) {
  const t = useT();
  const { action, clashes } = useClashAction(addMeetingsAction);
  const [days, setDays] = useState<number[]>([]);
  const [warnings, setWarnings] = useState<ClashView[]>([]);
  return (
    <ActionForm
      action={action}
      successMessage={t("academics.schedule.added")}
      onSuccess={(d) => {
        setWarnings((d as { warnings: ClashView[] }).warnings ?? []);
        setDays([]);
      }}
      className="space-y-3"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="force" defaultValue="" />
      <WeekdayPicker value={days} onChange={setDays} workingDays={workingDays} legend={t("academics.form.weekdays")} />
      <div className="grid grid-cols-2 gap-3">
        <TextField name="startTime" type="time" label={t("academics.form.startTime")} required />
        <TextField name="endTime" type="time" label={t("academics.form.endTime")} required />
      </div>
      {rooms.length > 0 && <SelectField name="roomId" label={t("academics.rooms.room")} options={rooms.map((r) => ({ value: r.id, label: r.name }))} placeholder={t("academics.schedule.sectionRoom")} />}
      <ClashPanel clashes={clashes} />
      <StudentWarnings clashes={warnings} />
      <SubmitButton size="sm">{t("academics.schedule.add")}</SubmitButton>
    </ActionForm>
  );
}

export function AddOneOffForm({ slug, sectionId, rooms, today }: { slug: string; sectionId: string; rooms: Room[]; today: string }) {
  const t = useT();
  const { action, clashes } = useClashAction(addOneOffAction);
  return (
    <ActionForm action={action} successMessage={t("academics.sessions.oneOffAdded")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="force" defaultValue="" />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField name="date" type="date" label={t("common.date")} required defaultValue={today} />
        <TextField name="startTime" type="time" label={t("academics.form.startTime")} required />
        <TextField name="endTime" type="time" label={t("academics.form.endTime")} required />
      </div>
      {rooms.length > 0 && <SelectField name="roomId" label={t("academics.rooms.room")} options={rooms.map((r) => ({ value: r.id, label: r.name }))} placeholder={t("academics.schedule.sectionRoom")} />}
      <ClashPanel clashes={clashes} />
      <SubmitButton size="sm" variant="secondary">
        {t("academics.sessions.addOneOff")}
      </SubmitButton>
    </ActionForm>
  );
}

export function CancelSessionForm({ slug, id, label }: { slug: string; id: string; label: string }) {
  const t = useT();
  return (
    <details className="group">
      <summary className={buttonClass("ghost", "sm", "cursor-pointer list-none")} aria-label={t("academics.sessions.cancelFor", { session: label })}>
        {t("academics.sessions.cancel")}
      </summary>
      <ActionForm action={cancelSessionAction} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-3">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="id" value={id} />
        <TextField name="reason" label={t("academics.sessions.reason")} required maxLength={200} className="min-w-48 flex-1" placeholder={t("academics.sessions.reasonPlaceholder")} />
        <SubmitButton size="sm" variant="danger">
          {t("academics.sessions.confirmCancel")}
        </SubmitButton>
      </ActionForm>
    </details>
  );
}

export function EditSectionForm({
  slug,
  section,
  rooms,
}: {
  slug: string;
  section: { id: string; name: string; capacity: number | null; room_id: string | null; end_date: string | null };
  rooms: Room[];
}) {
  const t = useT();
  return (
    <ActionForm action={updateSectionAction} successMessage={t("common.saved")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sectionId" value={section.id} />
      <TextField name="name" label={t("academics.form.name")} required defaultValue={section.name} maxLength={100} />
      <div className="grid grid-cols-2 gap-3">
        <TextField name="capacity" type="number" min={1} inputMode="numeric" label={t("academics.form.capacity")} defaultValue={section.capacity ?? ""} />
        <TextField name="endDate" type="date" label={t("academics.form.endDate")} defaultValue={section.end_date ?? ""} />
      </div>
      <SelectField name="roomId" label={t("academics.rooms.room")} defaultValue={section.room_id ?? ""} options={rooms.map((r) => ({ value: r.id, label: r.name }))} placeholder={t("common.none")} />
      <SubmitButton size="sm" variant="secondary">
        {t("common.save")}
      </SubmitButton>
    </ActionForm>
  );
}

/** Search active students (server action, no names in URLs) and enroll the selected ones from a date. */
export function EnrollPanel({ slug, sectionId, defaultDate, enrolledIds, seatsLeft }: { slug: string; sectionId: string; defaultDate: string; enrolledIds: string[]; seatsLeft: number | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<StudentPick[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<{ enrolled: number; failed: { personId: string; message: string }[]; warnings: string[] } | null>(null);

  const search = async (term: string) => {
    setBusy(true);
    setSearchErr(null);
    const fd = new FormData();
    fd.set("slug", slug);
    fd.set("q", term);
    try {
      const r = await searchStudentsAction(fd);
      if (r.ok) {
        setRows(r.data.rows);
        setTotal(r.data.total);
      } else setSearchErr(r.error.message);
    } catch {
      setSearchErr(t("common.connectionLost"));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className={buttonClass("primary", "md")}
        onClick={() => {
          setOpen(true);
          void search("");
        }}
      >
        <UserPlus aria-hidden className="h-4 w-4" />
        {t("academics.enroll.open")}
      </button>
    );
  }
  const names = new Map((rows ?? []).map((r) => [r.personId, r.name]));
  return (
    <div className="space-y-3">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search(q);
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-48 flex-1">
          <label htmlFor="enroll-q" className="mb-1 block text-sm font-medium">
            {t("academics.enroll.search")}
          </label>
          <input id="enroll-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} className={inputClass} placeholder={t("academics.enroll.searchPlaceholder")} />
        </div>
        <button type="submit" className={buttonClass("secondary")} disabled={busy}>
          {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Search aria-hidden className="h-4 w-4" />}
          {t("common.search")}
        </button>
      </form>
      {searchErr && <Alert tone="error">{searchErr}</Alert>}
      {seatsLeft !== null && (
        <p className="text-sm text-ink-muted" aria-live="polite">
          {t("academics.enroll.seatsLeft", { n: Math.max(seatsLeft, 0) })}
        </p>
      )}
      {rows && (
        <ActionForm
          action={enrollStudentsAction}
          onSuccess={(d) => {
            setResult(d as typeof result);
            setPicked([]);
          }}
          className="space-y-3"
        >
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="sectionId" value={sectionId} />
          {rows.length === 0 ? (
            <p className="text-sm text-ink-muted">{t("academics.enroll.noResults")}</p>
          ) : (
            <fieldset>
              <legend className="sr-only">{t("academics.enroll.pick")}</legend>
              <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {rows.map((r) => {
                  const already = enrolledIds.includes(r.personId);
                  return (
                    <li key={r.personId}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70">
                        <input
                          type="checkbox"
                          name="personIds"
                          value={r.personId}
                          disabled={already}
                          checked={picked.includes(r.personId)}
                          onChange={(e) => setPicked(e.target.checked ? [...picked, r.personId] : picked.filter((x) => x !== r.personId))}
                          className="h-5 w-5 accent-brand-700"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{r.name}</span>
                          <span className="block text-xs text-ink-muted">
                            {[r.number, r.localName, r.campus].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        {already && <Badge tone="ok">{t("academics.enroll.already")}</Badge>}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {total > rows.length && <p className="mt-1 text-xs text-ink-muted">{t("academics.enroll.refine", { shown: rows.length, total })}</p>}
            </fieldset>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <TextField name="startDate" type="date" label={t("academics.enroll.startDate")} required defaultValue={defaultDate} hint={t("academics.enroll.startHint")} />
            <SubmitButton>{t("academics.enroll.submit", { n: picked.length })}</SubmitButton>
          </div>
          {result && (
            <div className="space-y-2" aria-live="polite">
              {result.enrolled > 0 && <Alert tone="success">{t("academics.enroll.done", { n: result.enrolled })}</Alert>}
              {result.failed.length > 0 && (
                <Alert tone="error" title={t("academics.enroll.failed", { n: result.failed.length })}>
                  <ul className="list-disc pl-5">
                    {result.failed.map((f) => (
                      <li key={f.personId}>
                        {names.get(f.personId) ?? "—"}: {f.message}
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}
              {result.warnings.length > 0 && <Alert tone="warning">{t("academics.enroll.timetableClash", { sections: result.warnings.join(", ") })}</Alert>}
            </div>
          )}
        </ActionForm>
      )}
    </div>
  );
}
