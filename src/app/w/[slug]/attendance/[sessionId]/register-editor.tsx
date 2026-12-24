"use client";
// One-hand register editor (spec 5E, section 6 "Mobile").
// - Everyone starts unmarked; "Mark all present" fills only unmarked rows.
// - Live totals, highlighted unmarked rows, jump to next unmarked, explicit Save draft + autosave.
// - Submit needs every learner marked; one submitKey per submit sequence, reused on retry.
// - Connection loss: marks stay in component state only (never in browser storage); Retry first asks
//   the server whether the register was already saved.
// - Conflicts are routed to the teacher for review; nothing is silently overwritten.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, GitCompareArrows, ListChecks, Loader2, RefreshCw, StickyNote, WifiOff } from "lucide-react";
import { Alert, Avatar, Button, cx } from "@/components/ui";
import { Ring } from "@/components/figures";
import { Sheet } from "@/components/sheet";
import { useLocale, useT } from "@/components/i18n";
import { inputClass } from "@/components/form";
import type { ActionResult } from "@/server/errors";
import { MARK_STYLE } from "../badges";
import { liveRate, MARK_KEYS, pct, type MarkKey } from "../rate";
import { fmtTime } from "../format";
import { loadRegisterAction, registerStateAction, saveDraftAction, submitRegisterAction, type MarkInput } from "../actions";

export interface EditorRow {
  personId: string;
  displayName: string;
  localName: string | null;
  studentNumber: string;
}
interface Mark {
  status: MarkKey | null;
  note: string | null;
}
type Marks = Record<string, Mark>;
type ServerEntry = { personId: string; status: MarkKey | null; note: string | null };
type ActionError = Extract<ActionResult<unknown>, { ok: false }>["error"];

interface Diff {
  personId: string;
  name: string;
  mine: Mark;
  server: Mark;
}
interface Conflict {
  submitted: boolean;
  version: number;
  diffs: Diff[];
  choices: Record<string, "mine" | "server">;
  rows: EditorRow[] | null;
}
type Problem = { kind: "offline"; op: "save" | "submit" } | { kind: "error"; message: string } | { kind: "roster" } | null;

const hasKhmer = (s: string) => /[\u1780-\u17FF]/.test(s);

function newKey(): string {
  return crypto.randomUUID();
}

const sameMark = (a: Mark | undefined, b: Mark | undefined) => (a?.status ?? null) === (b?.status ?? null) && (a?.note ?? null) === (b?.note ?? null);

export function RegisterEditor(props: {
  slug: string;
  sessionId: string;
  timezone: string;
  initialVersion: number;
  initialSavedAt: string | null;
  rows: EditorRow[];
  marks: Marks;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();

  const [rows, setRows] = useState<EditorRow[]>(props.rows);
  const [marks, setMarks] = useState<Marks>(props.marks);
  const [version, setVersion] = useState(props.initialVersion);
  const [seq, setSeq] = useState(0);
  const [savedSeq, setSavedSeq] = useState(0);
  const [lastSaved, setLastSaved] = useState<{ at: string; auto: boolean } | null>(props.initialSavedAt ? { at: props.initialSavedAt, auto: false } : null);
  const [phase, setPhase] = useState<"idle" | "saving" | "submitting" | "checking">("idle");
  const [problem, setProblem] = useState<Problem>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [openNotes, setOpenNotes] = useState<Set<string>>(new Set());
  const [online, setOnline] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [highlightMissing, setHighlightMissing] = useState(false);

  const submitKey = useRef<string | null>(null);
  const lostSubmit = useRef(false);
  const autoRetries = useRef(0);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const cursor = useRef<string | null>(null);
  const conflictRef = useRef<HTMLDivElement>(null);

  // Latest state for async callbacks (avoids stale closures in autosave / retries).
  const live = useRef({ rows, marks, version, seq });
  live.current = { rows, marks, version, seq };

  const dirty = seq !== savedSeq;
  const busy = phase !== "idle";
  const [party, setParty] = useState(false);
  const totals = useMemo(() => liveRate(rows.map((r) => marks[r.personId]?.status ?? null)), [rows, marks]);
  const unmarkedIds = useMemo(() => rows.filter((r) => !marks[r.personId]?.status).map((r) => r.personId), [rows, marks]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // Warn before leaving with unsaved marks (they exist only on this screen).
  useEffect(() => {
    if (!dirty || submittedAt) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, submittedAt]);

  // Everyone is marked, by a tap just now: not when a finished draft is opened.
  const complete = rows.length > 0 && !unmarkedIds.length;
  const wasComplete = useRef(complete);
  useEffect(() => {
    if (complete !== wasComplete.current) setParty(complete);
    wasComplete.current = complete;
  }, [complete]);

  useEffect(() => {
    if (conflict) conflictRef.current?.focus();
  }, [conflict]);

  const edit = (fn: (m: Marks) => Marks) => {
    setMarks((m) => fn(m));
    setSeq((s) => s + 1);
    setFlash(null);
    setConfirming(false);
    setProblem((p) => (p?.kind === "error" ? null : p)); // answered, or shown again by the next try
  };

  const setStatus = (pid: string, status: MarkKey) => {
    cursor.current = pid;
    edit((m) => ({ ...m, [pid]: { status, note: m[pid]?.note ?? null } }));
  };
  const setNote = (pid: string, note: string) => edit((m) => ({ ...m, [pid]: { status: m[pid]?.status ?? null, note: note || null } }));
  const markAllPresent = () =>
    edit((m) => {
      const next = { ...m };
      for (const r of live.current.rows) if (!next[r.personId]?.status) next[r.personId] = { status: "present", note: next[r.personId]?.note ?? null };
      return next;
    });

  const focusRow = (pid: string) => {
    const el = rowRefs.current.get(pid);
    if (!el) return;
    cursor.current = pid;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.querySelector<HTMLButtonElement>("button[aria-pressed]")?.focus({ preventScroll: true });
  };

  const jumpNext = () => {
    if (!unmarkedIds.length) return;
    const idx = cursor.current ? rows.findIndex((r) => r.personId === cursor.current) : -1;
    const next = rows.slice(idx + 1).find((r) => !marks[r.personId]?.status) ?? rows.find((r) => !marks[r.personId]?.status);
    if (next) focusRow(next.personId);
  };

  const payload = (): MarkInput[] => {
    const { rows: rs, marks: ms } = live.current;
    return rs.map((r) => ({ personId: r.personId, status: ms[r.personId]?.status ?? null, note: ms[r.personId]?.note ?? null }));
  };

  // ───── Conflicts ─────

  const resolveConflict = useCallback(
    async (err: ActionError, op: "save" | "submit") => {
      const server = (err.data?.server ?? null) as { version: number; status?: string; entries: ServerEntry[] } | null;
      // Prefer a fresh read (names for learners added since this screen loaded).
      let fresh: { version: number; status: string | null; rows: EditorRow[]; entries: ServerEntry[] } | null = null;
      try {
        const r = await loadRegisterAction(props.slug, props.sessionId);
        if (r.ok)
          fresh = {
            version: r.data.version,
            status: r.data.status,
            rows: r.data.entries.map((e) => ({ personId: e.personId, displayName: e.displayName, localName: e.localName, studentNumber: e.studentNumber })),
            entries: r.data.entries.map((e) => ({ personId: e.personId, status: e.status as MarkKey | null, note: e.note })),
          };
      } catch {
        /* fall back to the data returned with the conflict */
      }
      const srvVersion = fresh?.version ?? server?.version ?? live.current.version;
      const srvStatus = fresh?.status ?? server?.status ?? "draft";
      const srvEntries = fresh?.entries ?? server?.entries ?? [];
      const { rows: rs, marks: ms } = live.current;
      const names = new Map([...rs, ...(fresh?.rows ?? [])].map((r) => [r.personId, r.displayName]));
      const srvMap = new Map(srvEntries.map((e) => [e.personId, { status: e.status, note: e.note }]));
      const ids = [...new Set([...rs.map((r) => r.personId), ...srvEntries.map((e) => e.personId)])].filter((id) => names.has(id));
      const diffs: Diff[] = ids
        .filter((id) => !sameMark(ms[id], srvMap.get(id)))
        .map((id) => ({ personId: id, name: names.get(id)!, mine: ms[id] ?? { status: null, note: null }, server: srvMap.get(id) ?? { status: null, note: null } }));
      const rosterChanged = !!fresh && (fresh.rows.length !== rs.length || fresh.rows.some((r, i) => r.personId !== rs[i]?.personId));
      const submitted = srvStatus === "submitted";
      if (!submitted && diffs.length === 0 && autoRetries.current < 2) {
        // The server already holds exactly these marks (e.g. our own save whose response was lost):
        // nothing to review, so adopt its version and carry on.
        autoRetries.current++;
        setVersion(srvVersion);
        live.current.version = srvVersion;
        if (rosterChanged && fresh) {
          setRows(fresh.rows);
          live.current.rows = fresh.rows;
        }
        return op === "submit" ? "retry-submit" : "retry-save";
      }
      setConflict({
        submitted,
        version: srvVersion,
        diffs,
        rows: fresh?.rows ?? null,
        choices: Object.fromEntries(diffs.map((d) => [d.personId, d.mine.status === null && d.server.status !== null ? "server" : "mine"])),
      });
      return "review";
    },
    [props.slug, props.sessionId],
  );

  const applyChoices = () => {
    if (!conflict || conflict.submitted) return;
    const c = conflict;
    edit((m) => {
      const next = { ...m };
      for (const d of c.diffs) next[d.personId] = c.choices[d.personId] === "server" ? d.server : d.mine;
      return next;
    });
    if (c.rows) setRows(c.rows);
    setVersion(c.version);
    setConflict(null);
    submitKey.current = null;
    setFlash(t("attendance.conflict.applied"));
  };

  // ───── Errors ─────

  const handleError = async (err: ActionError, op: "save" | "submit"): Promise<"retry-save" | "retry-submit" | "done"> => {
    if (err.code === "conflict" && err.data?.server) {
      const r = await resolveConflict(err, op);
      return r === "review" ? "done" : r;
    }
    if (err.code === "validation" && Array.isArray(err.data?.missing)) {
      const missing = err.data.missing as string[];
      const known = new Set(live.current.rows.map((r) => r.personId));
      if (missing.some((id) => !known.has(id))) setProblem({ kind: "roster" });
      else {
        setHighlightMissing(true);
        setProblem({ kind: "error", message: err.message });
        if (missing[0]) focusRow(missing[0]);
      }
      return "done";
    }
    if (err.code === "validation" && err.fields?.marks) {
      setProblem({ kind: "roster" });
      return "done";
    }
    setProblem({ kind: "error", message: err.message });
    return "done";
  };

  // ───── Save draft ─────

  const doSave = useCallback(
    async (auto: boolean): Promise<void> => {
      const snap = live.current.seq;
      setPhase("saving");
      setProblem(null);
      let res: Awaited<ReturnType<typeof saveDraftAction>>;
      try {
        res = await saveDraftAction(props.slug, { sessionId: props.sessionId, baseVersion: live.current.version, marks: payload() });
      } catch {
        setPhase("idle");
        setProblem({ kind: "offline", op: "save" });
        return;
      }
      if (!res.ok) {
        setPhase("idle");
        const next = await handleError(res.error, "save");
        if (next === "retry-save") return doSave(auto);
        return;
      }
      autoRetries.current = 0;
      setVersion(res.data.version);
      live.current.version = res.data.version;
      setSavedSeq(snap);
      setLastSaved({ at: new Date(res.data.savedAt).toISOString(), auto });
      setPhase("idle");
    },
    [props.slug, props.sessionId],
  );

  // Autosave a few seconds after the last change, only when nothing else is going on.
  useEffect(() => {
    if (!dirty || busy || conflict || problem || confirming || !online || submittedAt) return;
    const h = setTimeout(() => void doSave(true), 5000);
    return () => clearTimeout(h);
  }, [seq, dirty, busy, conflict, problem, confirming, online, submittedAt, doSave]);

  // ───── Submit ─────

  const askSubmit = () => {
    setFlash(null);
    if (unmarkedIds.length) {
      setHighlightMissing(true);
      setProblem({ kind: "error", message: t("attendance.register.needAllMarked", { count: unmarkedIds.length }) });
      focusRow(unmarkedIds[0]);
      return;
    }
    setProblem(null);
    setConfirming(true);
  };

  const success = (at: Date | string) => {
    lostSubmit.current = false;
    autoRetries.current = 0;
    submitKey.current = null;
    setSavedSeq(live.current.seq);
    setSubmittedAt(new Date(at).toISOString());
    setPhase("idle");
    setConfirming(false);
    // Show the server's snapshot (read-only view with corrections).
    router.refresh();
  };

  const doSubmit = async (): Promise<void> => {
    setConfirming(false);
    setProblem(null);
    submitKey.current ??= newKey();
    const key = submitKey.current;
    if (lostSubmit.current) {
      // The previous attempt's response was lost: ask the server before sending again.
      setPhase("checking");
      try {
        const st = await registerStateAction(props.slug, props.sessionId);
        if (!st.ok) {
          setPhase("idle");
          setProblem({ kind: "error", message: st.error.message });
          return;
        }
        if (st.data.status === "submitted") {
          if (st.data.submitKey === key) return success(st.data.submittedAt ?? new Date());
          lostSubmit.current = false;
          submitKey.current = null;
          setPhase("idle");
          await resolveConflict({ code: "conflict", message: "", data: { server: { version: st.data.version, status: "submitted", entries: [] } } }, "submit");
          return;
        }
      } catch {
        setPhase("idle");
        setProblem({ kind: "offline", op: "submit" });
        return;
      }
    }
    setPhase("submitting");
    let res: Awaited<ReturnType<typeof submitRegisterAction>>;
    try {
      res = await submitRegisterAction(props.slug, { sessionId: props.sessionId, baseVersion: live.current.version, submitKey: key, marks: payload() });
    } catch {
      lostSubmit.current = true;
      setPhase("idle");
      setProblem({ kind: "offline", op: "submit" });
      return;
    }
    if (res.ok) return success(res.data.submittedAt);
    // A definite answer from the server: this key was not accepted; a later attempt gets a new one.
    lostSubmit.current = false;
    submitKey.current = null;
    setPhase("idle");
    const next = await handleError(res.error, "submit");
    if (next === "retry-submit") return doSubmit();
  };

  const retry = () => {
    if (problem?.kind !== "offline") return;
    if (problem.op === "submit") void doSubmit();
    else void doSave(false);
  };

  const updateRoster = async () => {
    setPhase("checking");
    try {
      const r = await loadRegisterAction(props.slug, props.sessionId);
      setPhase("idle");
      if (!r.ok) return setProblem({ kind: "error", message: r.error.message });
      if (r.data.status === "submitted") return router.refresh();
      const freshRows = r.data.entries.map((e) => ({ personId: e.personId, displayName: e.displayName, localName: e.localName, studentNumber: e.studentNumber }));
      const known = new Set(live.current.rows.map((x) => x.personId));
      setRows(freshRows);
      // Keep local marks; learners new to this screen start unmarked. The local version is kept so
      // any competing edit is still detected on the next save.
      edit((m) => {
        const next: Marks = {};
        for (const row of freshRows) next[row.personId] = known.has(row.personId) ? (m[row.personId] ?? { status: null, note: null }) : { status: null, note: null };
        return next;
      });
      setProblem(null);
      setFlash(t("attendance.register.rosterUpdated"));
    } catch {
      setPhase("idle");
      setProblem({ kind: "offline", op: "save" });
    }
  };

  // ───── Render ─────

  const saveStatus =
    phase === "saving"
      ? t("attendance.register.saving")
      : phase === "submitting"
        ? t("attendance.register.submitting")
        : phase === "checking"
          ? t("attendance.register.checking")
          : problem?.kind === "offline"
            ? t("attendance.register.failed")
            : dirty
              ? t("attendance.register.unsaved")
              : lastSaved
                ? t(lastSaved.auto ? "attendance.register.autosaved" : "attendance.register.lastSaved", { time: fmtTime(locale, lastSaved.at, props.timezone) })
                : t("attendance.register.notSavedYet");

  if (submittedAt)
    return (
      <Alert tone="success" title={t("attendance.status.submitted")}>
        {t("attendance.register.submittedOk", { time: fmtTime(locale, submittedAt, props.timezone) })}
      </Alert>
    );

  return (
    <div className="space-y-4">
      {!online && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
          <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
          {t("attendance.register.offlineDevice")}
        </div>
      )}

      {conflict && (
        <ConflictPanel
          panelRef={conflictRef}
          conflict={conflict}
          onChoose={(pid, c) => setConflict({ ...conflict, choices: { ...conflict.choices, [pid]: c } })}
          onAll={(c) => setConflict({ ...conflict, choices: Object.fromEntries(conflict.diffs.map((d) => [d.personId, c])) })}
          onApply={applyChoices}
          onOpenSubmitted={() => {
            setSavedSeq(live.current.seq);
            router.refresh();
          }}
        />
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={markAllPresent} disabled={!unmarkedIds.length || !!conflict} title={t("attendance.register.markAllHint")} aria-describedby="mark-all-hint">
          <ListChecks aria-hidden className="h-4 w-4" />
          {t("attendance.register.markAll")}
        </Button>
        <Button variant="ghost" onClick={jumpNext} disabled={!unmarkedIds.length}>
          <ChevronDown aria-hidden className="h-4 w-4" />
          {t("attendance.register.jumpNext")}
        </Button>
        <span className="text-sm text-ink-muted max-sm:sr-only" id="mark-all-hint">
          {t("attendance.register.markAllHint")}
        </span>
      </div>

      {flash && (
        <Alert tone="info" role="status">
          {flash}
        </Alert>
      )}

      {rows.length === 0 ? (
        <Alert tone="info" title={t("attendance.register.emptyRoster")}>
          {t("attendance.register.emptyRosterBody")}
        </Alert>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => {
            const m = marks[r.personId] ?? { status: null, note: null };
            const unmarked = !m.status;
            const noteOpen = openNotes.has(r.personId);
            const noteId = `note-${r.personId}`;
            return (
              <li
                key={r.personId}
                data-pid={r.personId}
                ref={(el) => {
                  if (el) rowRefs.current.set(r.personId, el);
                  else rowRefs.current.delete(r.personId);
                }}
                className={cx("scroll-mb-40 scroll-mt-24 rounded-2xl border bg-card p-3 card-shadow", unmarked && highlightMissing ? "border-warn bg-warn-50" : "border-line")}
              >
                <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:gap-4">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="relative shrink-0">
                      <Avatar name={r.displayName} />
                      {m.status && <MarkDot key={m.status} mark={m.status} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold leading-snug text-ink">{r.displayName}</p>
                      <p className="flex flex-wrap items-center gap-x-2 text-sm leading-snug text-ink-muted">
                        {r.localName && (
                          <span className="break-words" lang={hasKhmer(r.localName) ? "km" : undefined}>
                            {r.localName}
                          </span>
                        )}
                        <span>{r.studentNumber}</span>
                      </p>
                      {unmarked && <span className={highlightMissing ? "text-sm font-medium text-warn" : "sr-only"}>{t("attendance.status.unmarked")}</span>}
                    </div>
                    <button
                      type="button"
                      aria-expanded={noteOpen}
                      aria-controls={noteId}
                      aria-label={`${noteOpen ? t("attendance.register.hideNote") : m.note ? t("attendance.register.editNote") : t("attendance.register.addNote")}: ${r.displayName}`}
                      title={m.note ? t("attendance.register.hasNote") : t("attendance.register.addNote")}
                      className={cx("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-surface-2", m.note || noteOpen ? "bg-brand-50 text-brand-700" : "text-ink-muted")}
                      onClick={() =>
                        setOpenNotes((s) => {
                          const n = new Set(s);
                          if (n.has(r.personId)) n.delete(r.personId);
                          else n.add(r.personId);
                          return n;
                        })
                      }
                    >
                      <StickyNote aria-hidden className="h-5 w-5" />
                    </button>
                  </div>
                  <div role="group" aria-label={t("attendance.register.rowLabel", { name: r.displayName })} className="grid grid-cols-4 gap-1.5 md:w-[25rem] md:shrink-0">
                    {MARK_KEYS.map((k) => {
                      const s = MARK_STYLE[k];
                      const on = m.status === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={on}
                          disabled={!!conflict}
                          onClick={() => setStatus(r.personId, k)}
                          className={cx(
                            "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1 text-[13px] font-medium leading-tight disabled:opacity-60 sm:flex-row sm:gap-1.5 sm:text-sm",
                            on ? s.on : cx("bg-card", s.off),
                          )}
                        >
                          <s.Icon aria-hidden className="h-5 w-5 shrink-0" />
                          <span className="max-w-full break-words text-center">{t(`attendance.mark.${k}`)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                {noteOpen && (
                  <div id={noteId} className="mt-3 animate-reveal">
                    <label htmlFor={`${noteId}-input`} className="mb-1 block text-sm font-medium text-ink">
                      {t("attendance.register.noteLabel", { name: r.displayName })}
                    </label>
                    <textarea
                      id={`${noteId}-input`}
                      maxLength={500}
                      rows={2}
                      value={m.note ?? ""}
                      disabled={!!conflict}
                      aria-describedby={`${noteId}-hint`}
                      onChange={(e) => setNote(r.personId, e.target.value)}
                      className={cx(inputClass, "min-h-16")}
                    />
                    <p id={`${noteId}-hint`} className="mt-1 text-xs text-ink-muted">
                      {t("attendance.register.noteHint")}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Sticky action bar: above the mobile bottom navigation, at the bottom on desktop. */}
      <div className="sticky bottom-[calc(56px_+_env(safe-area-inset-bottom))] z-30 -mx-3 border-t border-line bg-card px-3 py-2.5 shadow-[0_-4px_16px_rgba(6,14,28,0.08)] sm:mx-0 sm:rounded-2xl sm:border sm:px-4 lg:bottom-4">
        {problem?.kind === "offline" && (
          <div role="alert" className="mb-3 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
            <p className="flex items-center gap-2 font-semibold">
              <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
              {t("attendance.register.offlineTitle")}
            </p>
            <p className="mt-0.5">{t("attendance.register.offlineBody")}</p>
            <Button variant="secondary" size="sm" className="mt-2 min-h-11" onClick={retry} disabled={busy}>
              <RefreshCw aria-hidden className="h-4 w-4" />
              {t("common.retry")}
            </Button>
          </div>
        )}
        {problem?.kind === "error" && (
          <Alert tone="error" className="mb-3">
            {problem.message}
          </Alert>
        )}
        {problem?.kind === "roster" && (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
            <span className="flex-1">{t("attendance.register.rosterChanged")}</span>
            <Button variant="secondary" size="sm" className="min-h-11" onClick={updateRoster} disabled={busy}>
              <RefreshCw aria-hidden className="h-4 w-4" />
              {t("attendance.register.rosterUpdate")}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
            <span className="relative shrink-0">
              <Ring value={rows.length ? (rows.length - unmarkedIds.length) / rows.length : 0} label={t("attendance.register.marked", { marked: rows.length - unmarkedIds.length, total: rows.length })} size={52} stroke={6} tone={complete ? "ok" : "brand"}>
                {complete ? <Check key="done" className={cx("h-6 w-6 text-ok", party && "animate-pop")} /> : <span className="text-sm font-bold tabular-nums text-ink">{unmarkedIds.length}</span>}
              </Ring>
              {party && <span aria-hidden className="confetti" />}
            </span>
            <div className="min-w-0 flex-1">
              <p role="status" className="truncate font-semibold leading-snug text-ink">
                {complete ? t("attendance.register.allMarked") : t("attendance.register.unmarkedCount", { count: unmarkedIds.length })}
              </p>
              <p className="flex flex-wrap gap-x-3 text-sm tabular-nums text-ink-muted">
                {MARK_KEYS.map((k) => {
                  const s = MARK_STYLE[k];
                  return (
                    <span key={k} className="inline-flex items-center gap-1" title={t(`attendance.mark.${k}`)}>
                      <s.Icon aria-hidden className={cx("h-4 w-4", s.off.split(" ")[0])} />
                      <span className="sr-only">{t(`attendance.mark.${k}`)}</span>
                      {totals[k]}
                    </span>
                  );
                })}
              </p>
            </div>
            <p role="status" className="max-w-28 text-right text-xs leading-snug text-ink-muted sm:max-w-none">
              {busy && <Loader2 aria-hidden className="mr-1 inline h-3.5 w-3.5 animate-spin" />}
              {saveStatus}
            </p>
          </div>
          <div className="flex flex-1 gap-2 sm:flex-none">
            <Button variant="secondary" onClick={() => void doSave(false)} disabled={busy || !!conflict || (!dirty && problem?.kind !== "offline")} className="max-sm:flex-1">
              {t("attendance.register.saveDraft")}
            </Button>
            <Button onClick={askSubmit} disabled={busy || !!conflict} className="px-5 max-sm:flex-1">
              {phase === "submitting" || phase === "checking" ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
              {t("attendance.register.submit")}
            </Button>
          </div>
        </div>
      </div>

      <Sheet open={confirming} onClose={() => setConfirming(false)} role="alertdialog" label={t("attendance.register.confirmTitle")}>
        <h2 className="text-lg font-semibold text-heading">{t("attendance.register.confirmTitle")}</h2>
        <ul className="mt-4 grid grid-cols-4 gap-2 text-center">
          {MARK_KEYS.map((k) => {
            const s = MARK_STYLE[k];
            return (
              <li key={k} className="rounded-xl bg-surface-2 px-1 py-2.5">
                <s.Icon aria-hidden className={cx("mx-auto h-5 w-5", s.off.split(" ")[0])} />
                <strong className="block text-xl tabular-nums text-ink">{totals[k]}</strong>
                <span className="block break-words text-xs text-ink-muted">{t(`attendance.mark.${k}`)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm text-ink-muted">
          {t("attendance.rate.label")}:{" "}
          <strong className="text-ink">{totals.eligible ? t("attendance.rate.calc", { attended: totals.attended, eligible: totals.eligible, rate: pct(totals.rate) }) : t("attendance.rate.noEligible")}</strong>{" "}
          ({t("attendance.rate.formula")})
        </p>
        <p className="mt-3 text-ink">{t("attendance.register.confirmBody")}</p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void doSubmit()} autoFocus>
            {t("attendance.register.confirmSubmit")}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

/** The chosen mark as a small sign on the person's picture. The buttons say it in words. */
function MarkDot({ mark }: { mark: MarkKey }) {
  const s = MARK_STYLE[mark];
  return (
    <span aria-hidden className={cx("absolute -bottom-0.5 -right-0.5 flex h-[1.125rem] w-[1.125rem] animate-pop items-center justify-center rounded-full ring-2 ring-card", s.on.split(" ")[0])}>
      <s.Icon className="h-3 w-3 text-white" strokeWidth={3} />
    </span>
  );
}

// ───── Conflict review ─────

function ConflictPanel({
  panelRef,
  conflict,
  onChoose,
  onAll,
  onApply,
  onOpenSubmitted,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  conflict: Conflict;
  onChoose: (pid: string, c: "mine" | "server") => void;
  onAll: (c: "mine" | "server") => void;
  onApply: () => void;
  onOpenSubmitted: () => void;
}) {
  const t = useT();
  const markText = (m: Mark) => (m.status ? t(`attendance.mark.${m.status}`) : t("attendance.status.unmarked"));
  return (
    <div ref={panelRef} tabIndex={-1} role="alert" aria-labelledby="conflict-title" className="rounded-xl border-2 border-warn bg-warn-50 p-4 text-sm text-ink outline-none">
      <p id="conflict-title" className="flex items-center gap-2 text-base font-semibold text-warn">
        <GitCompareArrows aria-hidden className="h-5 w-5" />
        {conflict.submitted ? t("attendance.conflict.submittedTitle") : t("attendance.conflict.title")}
      </p>
      <p className="mt-1">{conflict.submitted ? t("attendance.conflict.submittedBody") : t("attendance.conflict.body")}</p>
      {conflict.diffs.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-card">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-surface text-xs text-ink-muted">
                <th scope="col" className="px-3 py-2">{t("attendance.conflict.learner")}</th>
                <th scope="col" className="px-3 py-2">{t("attendance.conflict.mine")}</th>
                <th scope="col" className="px-3 py-2">{t("attendance.conflict.server")}</th>
              </tr>
            </thead>
            <tbody>
              {conflict.diffs.map((d) => (
                <tr key={d.personId} className="border-b border-line last:border-0 align-top">
                  <th scope="row" className="px-3 py-2 font-medium">{d.name}</th>
                  {(["mine", "server"] as const).map((side) => {
                    const m = side === "mine" ? d.mine : d.server;
                    const chosen = conflict.choices[d.personId] === side;
                    return (
                      <td key={side} className="px-3 py-2">
                        {conflict.submitted ? (
                          <span>{markText(m)}</span>
                        ) : (
                          <label className={cx("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2", chosen ? "border-brand-700 bg-brand-50" : "border-line")}>
                            <input
                              type="radio"
                              className="h-5 w-5 accent-brand-700"
                              name={`choice-${d.personId}`}
                              checked={chosen}
                              onChange={() => onChoose(d.personId, side)}
                              aria-label={`${t("attendance.conflict.choice", { name: d.name })}: ${side === "mine" ? t("attendance.conflict.mine") : t("attendance.conflict.server")}`}
                            />
                            <span>
                              {markText(m)}
                              {m.note && <span className="block text-xs text-ink-muted">“{m.note}”</span>}
                            </span>
                          </label>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {conflict.submitted ? (
          <Button onClick={onOpenSubmitted}>{t("attendance.conflict.openSubmitted")}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={() => onAll("mine")}>
              {t("attendance.conflict.useMine")}
            </Button>
            <Button variant="secondary" onClick={() => onAll("server")}>
              {t("attendance.conflict.useServer")}
            </Button>
            <Button onClick={onApply}>{t("attendance.conflict.apply")}</Button>
          </>
        )}
      </div>
    </div>
  );
}
