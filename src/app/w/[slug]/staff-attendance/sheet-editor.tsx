"use client";
// Daily staff sheet, used like the class register: big buttons, live totals and one Save.
// - Everyone starts unmarked. Approved leave is filled in as a suggestion and stored only on Save.
// - "Mark all present" touches unmarked people only.
// - Only changed rows are sent. A conflict or a missing reason on one person never loses the rest,
//   and after a lost connection the same Save can be repeated safely.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarCheck2, ChevronDown, CircleDashed, GitCompareArrows, History, ListChecks, Loader2, PencilLine, WifiOff } from "lucide-react";
import { Alert, Badge, Button, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import type { SheetResult, StaffEntry, StaffSheetRow, StaffStatus } from "@/server/services/staff-attendance";
import { saveStaffSheetAction } from "./actions";
import { STATUS_KEYS, STATUS_STYLE, timesText } from "./status";

interface Mark {
  status: StaffStatus | null;
  checkIn: string;
  checkOut: string;
  note: string;
  reason: string;
}
interface RowState {
  saved: StaffEntry | null;
  mark: Mark;
  conflict: StaffEntry | null;
  problem: SheetResult["problems"][number] | null;
}

const fromEntry = (e: StaffEntry | null): Mark => ({ status: e?.status ?? null, checkIn: e?.checkIn ?? "", checkOut: e?.checkOut ?? "", note: e?.note ?? "", reason: "" });
const isAway = (s: StaffStatus | null) => s === "absent" || s === "on_leave";
/** What would be stored: times are left out for a day away. */
const effective = (m: Mark) => ({ status: m.status, checkIn: isAway(m.status) ? "" : m.checkIn, checkOut: isAway(m.status) ? "" : m.checkOut, note: m.note.trim() });
const markTimes = (m: Mark) => {
  const e = effective(m);
  return timesText({ checkIn: e.checkIn || null, checkOut: e.checkOut || null });
};
function isDirty(r: RowState): boolean {
  const m = effective(r.mark);
  if (!m.status) return false;
  const s = r.saved;
  return !s || s.status !== m.status || (s.checkIn ?? "") !== m.checkIn || (s.checkOut ?? "") !== m.checkOut || (s.note ?? "") !== m.note;
}
const suggestionFor = (r: StaffSheetRow): StaffStatus | null => (r.entry || !r.leave ? null : r.leave === "full" ? "on_leave" : "half_day");

function initialState(rows: StaffSheetRow[]): Record<string, RowState> {
  return Object.fromEntries(
    rows.map((r) => {
      const mark = fromEntry(r.entry);
      return [r.personId, { saved: r.entry, mark: { ...mark, status: mark.status ?? suggestionFor(r) }, conflict: null, problem: null }];
    }),
  );
}

type Message = { tone: "success" | "warning" | "error" | "offline"; text: string };

export function SheetEditor({ slug, date, rows }: { slug: string; date: string; rows: StaffSheetRow[] }) {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState(() => initialState(rows));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const refs = useRef(new Map<string, HTMLLIElement>());

  const list = useMemo(() => rows.filter((r) => state[r.personId]).map((r) => ({ row: r, st: state[r.personId] })), [rows, state]);
  const dirty = list.filter((x) => isDirty(x.st) && !x.st.conflict);
  const unmarked = list.filter((x) => !x.st.mark.status);
  const conflicts = list.filter((x) => x.st.conflict).length;
  const hasUnsaved = dirty.length > 0;

  useEffect(() => {
    if (!hasUnsaved && !conflicts) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [hasUnsaved, conflicts]);

  const edit = (id: string, patch: Partial<Mark>) => {
    setState((s) => ({ ...s, [id]: { ...s[id], mark: { ...s[id].mark, ...patch }, problem: null } }));
    setMessage(null);
  };
  const focusRow = (id: string) => {
    const el = refs.current.get(id);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.querySelector<HTMLButtonElement>("button[aria-pressed]")?.focus({ preventScroll: true });
  };
  const markAll = () => {
    setState((s) => Object.fromEntries(Object.entries(s).map(([id, r]) => [id, r.mark.status ? r : { ...r, mark: { ...r.mark, status: "present" as const } }])));
    setMessage(null);
  };
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  /** Continue from the other person's entry: keep it, or keep mine as a correction of it. */
  const resolve = (id: string, keep: "mine" | "theirs") =>
    setState((s) => {
      const r = s[id];
      return { ...s, [id]: { saved: r.conflict, mark: keep === "theirs" ? fromEntry(r.conflict) : r.mark, conflict: null, problem: null } };
    });

  const save = async () => {
    if (!dirty.length || busy) return;
    setBusy(true);
    setMessage(null);
    let res: Awaited<ReturnType<typeof saveStaffSheetAction>>;
    try {
      res = await saveStaffSheetAction(slug, {
        date,
        rows: dirty.map(({ row, st }) => {
          const m = effective(st.mark);
          return { personId: row.personId, status: m.status!, checkIn: m.checkIn, checkOut: m.checkOut, note: m.note, version: st.saved?.version ?? null, reason: st.mark.reason };
        }),
      });
    } catch {
      setMessage({ tone: "offline", text: t("common.connectionLost") });
      return;
    } finally {
      setBusy(false);
    }
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error.message });
      return;
    }
    const { saved, conflicts: clashes, problems } = res.data;
    setState((s) => {
      const next = { ...s };
      for (const x of saved) next[x.personId] = { saved: x.entry, mark: fromEntry(x.entry), conflict: null, problem: null };
      for (const x of clashes) next[x.personId] = { ...next[x.personId], conflict: x.current, problem: null };
      for (const x of problems) next[x.personId] = { ...next[x.personId], problem: x };
      return next;
    });
    const left = [...clashes, ...problems];
    if (left.length) {
      setMessage({ tone: "warning", text: t("workforce.attendance.partlySaved", { saved: saved.length, left: left.length }) });
      setOpen((o) => new Set([...o, ...problems.filter((p) => p.field === "checkOut").map((p) => p.personId)]));
      focusRow(left[0].personId);
    } else setMessage({ tone: "success", text: t("workforce.attendance.saved", { count: saved.length }) });
    router.refresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={markAll} disabled={!unmarked.length || busy} aria-describedby="sa-all-hint">
          <ListChecks aria-hidden className="h-4 w-4" />
          {t("workforce.attendance.markAll")}
        </Button>
        <Button variant="ghost" onClick={() => unmarked[0] && focusRow(unmarked[0].row.personId)} disabled={!unmarked.length}>
          <ChevronDown aria-hidden className="h-4 w-4" />
          {t("workforce.attendance.nextUnmarked")}
        </Button>
        <span id="sa-all-hint" className="text-sm text-ink-muted">
          {t("workforce.attendance.markAllHint")}
        </span>
      </div>

      <ul className="space-y-2">
        {list.map(({ row, st }) => {
          const id = row.personId;
          const { mark, saved, conflict, problem } = st;
          const changed = isDirty(st);
          const suggested = !saved && mark.status !== null && mark.status === suggestionFor(row);
          const isOpen = open.has(id);
          return (
            <li
              key={id}
              ref={(el) => {
                if (el) refs.current.set(id, el);
                else refs.current.delete(id);
              }}
              className={cx("scroll-mt-24 scroll-mb-48 rounded-xl border bg-white p-3 sm:p-4", conflict || problem ? "border-warn" : "border-line", !mark.status && "border-l-4 border-l-warn")}
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <p className="break-words font-medium text-ink">{row.displayName}</p>
                  {row.localName && (
                    <p lang="km" className="break-words text-sm text-ink">
                      {row.localName}
                    </p>
                  )}
                  <p className="text-xs text-ink-muted">
                    {row.employeeNumber} · {row.jobTitle}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {!mark.status && (
                      <Badge tone="warn" icon={CircleDashed}>
                        {t("workforce.attendance.unmarked")}
                      </Badge>
                    )}
                    {row.leave && (
                      <Badge tone="navy" icon={CalendarCheck2}>
                        {t(suggested ? "workforce.attendance.leaveSuggested" : row.leave === "full" ? "workforce.attendance.leaveFull" : "workforce.attendance.leaveHalf")}
                      </Badge>
                    )}
                    {changed && (
                      <Badge tone="warn" icon={PencilLine}>
                        {t("workforce.attendance.notSaved")}
                      </Badge>
                    )}
                    {row.changes > 0 && (
                      <Link href={`/w/${slug}/staff-attendance/${id}?month=${date.slice(0, 7)}`} className="inline-flex min-h-10 items-center gap-1 text-xs text-teal-700 hover:underline">
                        <History aria-hidden className="h-3.5 w-3.5" />
                        {t("workforce.attendance.corrected", { count: row.changes })}
                      </Link>
                    )}
                  </div>
                </div>
                <div role="group" aria-label={t("workforce.attendance.rowLabel", { name: row.displayName })} className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:w-[34rem] lg:shrink-0">
                  {STATUS_KEYS.map((k) => {
                    const s = STATUS_STYLE[k];
                    const on = mark.status === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={on}
                        disabled={busy || !!conflict}
                        onClick={() => edit(id, { status: k })}
                        className={cx(
                          "flex min-h-12 items-center justify-center gap-1 rounded-lg border-2 px-1 py-1 text-[13px] font-medium leading-tight transition-colors disabled:opacity-60",
                          on ? s.on : cx("bg-white", s.off),
                        )}
                      >
                        <s.Icon aria-hidden className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 break-words text-center">{t(`workforce.attendance.status.${k}`)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {conflict && (
                <div role="alert" className="mt-3 rounded-lg border border-warn/30 bg-warn-50 p-3 text-sm text-ink">
                  <p className="flex items-center gap-2 font-semibold text-warn">
                    <GitCompareArrows aria-hidden className="h-4 w-4 shrink-0" />
                    {t("workforce.attendance.conflict")}
                  </p>
                  <p className="mt-1">
                    {t("workforce.attendance.conflictTheirs")}: <strong>{t(`workforce.attendance.status.${conflict.status}`)}</strong> {timesText(conflict)}
                    {conflict.note && <span className="block break-words text-ink-muted">“{conflict.note}”</span>}
                  </p>
                  <p>
                    {t("workforce.attendance.conflictMine")}: <strong>{t(`workforce.attendance.status.${mark.status}`)}</strong> {markTimes(mark)}
                    {mark.note && <span className="block break-words text-ink-muted">“{mark.note}”</span>}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" className="min-h-10" onClick={() => resolve(id, "theirs")}>
                      {t("workforce.attendance.keepTheirs")}
                    </Button>
                    <Button variant="secondary" size="sm" className="min-h-10" onClick={() => resolve(id, "mine")}>
                      {t("workforce.attendance.keepMine")}
                    </Button>
                  </div>
                </div>
              )}

              {changed && saved && !conflict && (
                <div className="mt-3">
                  <label htmlFor={`reason-${id}`} className="mb-1 block text-sm font-medium text-ink">
                    {t("workforce.attendance.reason")}
                    <span aria-hidden className="text-danger">
                      {" *"}
                    </span>
                  </label>
                  <input
                    id={`reason-${id}`}
                    maxLength={300}
                    required
                    value={mark.reason}
                    aria-invalid={problem?.field === "reason"}
                    aria-describedby={`reason-hint-${id}`}
                    onChange={(e) => edit(id, { reason: e.target.value })}
                    className={inputClass}
                  />
                  <p id={`reason-hint-${id}`} className="mt-1 text-xs text-ink-muted">
                    {t("workforce.attendance.reasonHint")}
                  </p>
                </div>
              )}
              {problem && (
                <p role="alert" className="mt-2 text-sm text-danger">
                  {t(problem.key)}
                </p>
              )}

              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`more-${id}`}
                className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm text-teal-700 hover:bg-surface-2"
                onClick={() => toggle(id)}
              >
                <PencilLine aria-hidden className="h-4 w-4" />
                {t(isOpen ? "workforce.attendance.hideMore" : "workforce.attendance.more")}
                {markTimes(mark) && <span className="tabular-nums text-ink-muted">· {markTimes(mark)}</span>}
              </button>
              {isOpen && (
                <div id={`more-${id}`} className="mt-1 grid gap-3 sm:grid-cols-[10rem_10rem_1fr]">
                  {(["checkIn", "checkOut"] as const).map((k) => (
                    <div key={k}>
                      <label htmlFor={`${k}-${id}`} className="mb-1 block text-sm font-medium text-ink">
                        {t(`workforce.attendance.${k}`)}
                      </label>
                      <input
                        id={`${k}-${id}`}
                        type="time"
                        value={isAway(mark.status) ? "" : mark[k]}
                        disabled={isAway(mark.status) || !!conflict}
                        aria-invalid={k === "checkOut" && problem?.field === "checkOut"}
                        onChange={(e) => edit(id, { [k]: e.target.value })}
                        className={cx(inputClass, "disabled:bg-surface-2")}
                      />
                    </div>
                  ))}
                  <div>
                    <label htmlFor={`note-${id}`} className="mb-1 block text-sm font-medium text-ink">
                      {t("workforce.attendance.note")}
                    </label>
                    <input
                      id={`note-${id}`}
                      maxLength={500}
                      value={mark.note}
                      disabled={!!conflict}
                      aria-describedby={`note-hint-${id}`}
                      onChange={(e) => edit(id, { note: e.target.value })}
                      className={inputClass}
                    />
                    <p id={`note-hint-${id}`} className="mt-1 text-xs text-ink-muted">
                      {t("workforce.attendance.noteHint")}
                    </p>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {/* Above the mobile bottom navigation, at the bottom on desktop. */}
      <div className="sticky bottom-[calc(56px_+_env(safe-area-inset-bottom))] z-30 -mx-3 border-t border-line bg-white/95 px-3 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] backdrop-blur sm:mx-0 sm:rounded-xl sm:border lg:bottom-4">
        <div aria-live="polite">
          {message?.tone === "offline" ? (
            <p className="mb-2 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
              <WifiOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              {message.text}
            </p>
          ) : (
            message && (
              <Alert tone={message.tone} className="mb-2">
                {message.text}
              </Alert>
            )
          )}
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {STATUS_KEYS.map((k) => {
            const s = STATUS_STYLE[k];
            return (
              <span key={k} className="inline-flex items-center gap-1 tabular-nums">
                <s.Icon aria-hidden className={cx("h-4 w-4", s.off.split(" ")[0])} />
                {t(`workforce.attendance.status.${k}`)} <strong>{list.filter((x) => x.st.mark.status === k).length}</strong>
              </span>
            );
          })}
          <span className={cx("inline-flex items-center gap-1 tabular-nums", unmarked.length ? "font-semibold text-warn" : "text-ink-muted")}>
            <CircleDashed aria-hidden className="h-4 w-4" />
            {t("workforce.attendance.unmarked")} <strong>{unmarked.length}</strong>
          </span>
        </p>
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="min-w-0 text-xs text-ink-muted">
            {hasUnsaved
              ? t("workforce.attendance.toSave", { count: dirty.length })
              : conflicts
                ? t("workforce.attendance.toChoose", { count: conflicts })
                : t("workforce.attendance.nothingToSave")}
          </p>
          <Button onClick={() => void save()} disabled={busy || !hasUnsaved} className="shrink-0 px-6">
            {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            {message?.tone === "offline" ? t("common.retry") : t("common.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
