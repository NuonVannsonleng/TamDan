"use client";
// Result entry for one assessment (draft or returned results only).
// - Score (0 to max) or a non-graded mark (absent, excused, missing) per learner, plus a comment.
// - Save keeps a draft; Submit sends the whole roster for review (every learner needs an entry).
// - Optimistic concurrency: a stale version returns the server's results; nothing is silently
//   overwritten. On a lost response, Retry first asks the server what it holds.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleDashed, FileText, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { Alert, Badge, Button, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import type { ActionResult } from "@/server/errors";
import { assessmentStateAction, saveResultsAction, submitResultsAction } from "../../actions";
import { hasKhmer } from "../../ui";

const MARKS = ["graded", "absent", "excused", "missing"] as const;
type Mark = (typeof MARKS)[number];

export interface EditorRow {
  personId: string;
  displayName: string;
  localName: string | null;
  studentNumber: string;
  submission: { attempt: number; isLate: boolean } | null;
}
interface Value {
  score: string;
  mark: Mark;
  comment: string;
}
type Values = Record<string, Value>;
type ServerResult = { personId: string; score: number | null; mark: Mark | null; comment: string | null };
type Problem =
  | { kind: "offline"; op: "save" | "submit" }
  | { kind: "error"; message: string; fields?: Record<string, string>; missing?: string[] }
  | { kind: "conflict"; message: string; version: number; status: string; results: ServerResult[] }
  | null;

const toValue = (r: { score: number | null; mark: Mark | null; comment: string | null } | undefined): Value => ({
  score: r?.score === null || r?.score === undefined ? "" : String(r.score),
  mark: r?.mark ?? "graded",
  comment: r?.comment ?? "",
});

function parseScore(s: string): number | null {
  const v = s.trim().replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

export function ResultsEditor(props: {
  slug: string;
  assessmentId: string;
  maxScore: number;
  initialVersion: number;
  rows: EditorRow[];
  initial: Record<string, { score: number | null; mark: Mark | null; comment: string | null }>;
  submissionsHref: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [values, setValues] = useState<Values>(() => Object.fromEntries(props.rows.map((r) => [r.personId, toValue(props.initial[r.personId])])));
  const [version, setVersion] = useState(props.initialVersion);
  const [phase, setPhase] = useState<"idle" | "saving" | "submitting" | "checking">("idle");
  const [problem, setProblem] = useState<Problem>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const invalid = useMemo(() => {
    const out: Record<string, boolean> = {};
    for (const r of props.rows) {
      const v = values[r.personId];
      if (v.mark !== "graded") continue;
      const n = parseScore(v.score);
      if (n !== null && (Number.isNaN(n) || n < 0 || n > props.maxScore)) out[r.personId] = true;
    }
    return out;
  }, [values, props.rows, props.maxScore]);
  const entered = props.rows.filter((r) => values[r.personId].mark !== "graded" || values[r.personId].score.trim() !== "").length;
  const missing = new Set(problem?.kind === "error" ? (problem.missing ?? []) : []);

  const set = (personId: string, patch: Partial<Value>) => {
    setSaved(false);
    setValues((v) => ({ ...v, [personId]: { ...v[personId], ...patch } }));
  };

  const payload = () =>
    props.rows.map((r) => {
      const v = values[r.personId];
      return { personId: r.personId, score: v.mark === "graded" ? v.score.trim() || null : null, mark: v.mark, comment: v.comment.trim() || null };
    });

  const handle = (res: ActionResult<{ version: number }>, op: "save" | "submit") => {
    if (res.ok) {
      setVersion(res.data.version);
      setProblem(null);
      if (op === "submit") router.refresh();
      else setSaved(true);
      return;
    }
    const e = res.error;
    const server = (e.data as { server?: { version: number; status: string; results: ServerResult[] } } | undefined)?.server;
    if (e.code === "conflict" && server) {
      if (server.status !== "draft" && server.status !== "returned") {
        // Someone submitted meanwhile (or our earlier submit went through): show the current state.
        router.refresh();
      }
      setProblem({ kind: "conflict", message: e.message, version: server.version, status: server.status, results: server.results });
      return;
    }
    setProblem({ kind: "error", message: e.message, fields: e.fields, missing: (e.data as { missing?: string[] } | undefined)?.missing });
  };

  const runOp = async (op: "save" | "submit", baseVersion = version) => {
    if (Object.keys(invalid).length) {
      setProblem({ kind: "error", message: t("gradebook.error.scoreRange") });
      return;
    }
    setPhase(op === "save" ? "saving" : "submitting");
    setProblem(null);
    setConfirming(false);
    try {
      const input = { assessmentId: props.assessmentId, baseVersion, results: payload() };
      handle(op === "save" ? await saveResultsAction(props.slug, input) : await submitResultsAction(props.slug, input), op);
    } catch {
      setProblem({ kind: "offline", op });
    } finally {
      setPhase("idle");
    }
  };

  /** After a lost response: ask the server first, then retry only if nothing changed there. */
  const retry = async (op: "save" | "submit") => {
    setPhase("checking");
    try {
      const st = await assessmentStateAction(props.slug, props.assessmentId);
      if (!st.ok) {
        setProblem({ kind: "error", message: st.error.message });
        return;
      }
      if (st.data.status !== "draft" && st.data.status !== "returned") {
        router.refresh();
        return;
      }
      if (st.data.version === version) {
        setPhase("idle");
        await runOp(op, version);
        return;
      }
      setProblem({ kind: "conflict", message: t("gradebook.error.concurrentEdit"), version: st.data.version, status: st.data.status, results: st.data.results as ServerResult[] });
    } catch {
      setProblem({ kind: "offline", op });
    } finally {
      setPhase((p) => (p === "checking" ? "idle" : p));
    }
  };

  const applyServer = (c: Extract<Problem, { kind: "conflict" }>) => {
    const by = new Map(c.results.map((r) => [r.personId, r]));
    setValues(Object.fromEntries(props.rows.map((r) => [r.personId, toValue(by.get(r.personId))])));
    setVersion(c.version);
    setProblem(null);
  };
  const keepMine = (c: Extract<Problem, { kind: "conflict" }>) => {
    // Keep local entries and take the server's version, so the next save replaces the server's.
    setVersion(c.version);
    setProblem(null);
  };

  const busy = phase !== "idle";

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted" aria-live="polite">
        {t("gradebook.entry.progress", { entered, total: props.rows.length })}
        {saved && ` · ${t("gradebook.entry.saved")}`}
      </p>

      {problem?.kind === "error" && (
        <Alert tone="error" title={problem.message}>
          {problem.missing?.length ? t("gradebook.entry.missingHint", { count: problem.missing.length }) : null}
        </Alert>
      )}
      {problem?.kind === "conflict" && (
        <Alert tone="warning" title={problem.message}>
          <p>{t("gradebook.entry.conflictBody")}</p>
          {(problem.status === "draft" || problem.status === "returned") && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => applyServer(problem)}>
                <RefreshCw aria-hidden className="h-4 w-4" />
                {t("gradebook.entry.useServer")}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => keepMine(problem)}>
                {t("gradebook.entry.keepMine")}
              </Button>
            </div>
          )}
        </Alert>
      )}
      {problem?.kind === "offline" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
          <WifiOff aria-hidden className="h-4 w-4" />
          <span className="flex-1">{t("common.connectionLost")}</span>
          <Button size="sm" variant="secondary" onClick={() => retry(problem.op)} disabled={busy}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      <ul className="divide-y divide-line rounded-2xl border border-line bg-card card-shadow">
        {props.rows.map((r) => {
          const v = values[r.personId];
          const bad = invalid[r.personId] || !!(problem?.kind === "error" && problem.fields?.[`score.${r.personId}`]);
          const isMissing = missing.has(r.personId) && v.mark === "graded" && !v.score.trim();
          const scoreId = `score-${r.personId}`;
          return (
            <li key={r.personId} className={cx("space-y-2 px-4 py-3 sm:px-5", isMissing && "bg-warn-50")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words text-ink">{r.displayName}</p>
                  {r.localName && (
                    <p className="text-sm break-words" lang={hasKhmer(r.localName) ? "km" : undefined}>
                      {r.localName}
                    </p>
                  )}
                  <p className="text-xs text-ink-muted">{r.studentNumber}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {isMissing && (
                    <Badge tone="warn" icon={CircleDashed}>
                      {t("gradebook.result.notEntered")}
                    </Badge>
                  )}
                  {r.submission && props.submissionsHref && (
                    <Link href={`${props.submissionsHref}#sub-${r.personId}`} className="inline-flex min-h-9 items-center">
                      <Badge tone={r.submission.isLate ? "warn" : "brand"} icon={FileText}>
                        {r.submission.isLate ? t("gradebook.entry.submittedLate", { n: r.submission.attempt }) : t("gradebook.entry.submitted", { n: r.submission.attempt })}
                      </Badge>
                    </Link>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-28">
                  <label htmlFor={scoreId} className="mb-1 block text-xs font-medium text-ink-muted">
                    {t("gradebook.entry.score", { max: String(props.maxScore) })}
                  </label>
                  <input
                    id={scoreId}
                    inputMode="decimal"
                    autoComplete="off"
                    className={cx(inputClass, "tabular-nums")}
                    value={v.mark === "graded" ? v.score : ""}
                    disabled={v.mark !== "graded" || busy}
                    aria-invalid={bad}
                    aria-describedby={bad ? `${scoreId}-err` : undefined}
                    onChange={(e) => set(r.personId, { score: e.currentTarget.value })}
                  />
                </div>
                <div className="min-w-36 flex-1">
                  <label htmlFor={`mark-${r.personId}`} className="mb-1 block text-xs font-medium text-ink-muted">
                    {t("gradebook.entry.mark")}
                  </label>
                  <select
                    id={`mark-${r.personId}`}
                    className={inputClass}
                    value={v.mark}
                    disabled={busy}
                    onChange={(e) => set(r.personId, { mark: e.currentTarget.value as Mark })}
                  >
                    {MARKS.map((m) => (
                      <option key={m} value={m}>
                        {t(`gradebook.mark.${m}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {bad && (
                <p id={`${scoreId}-err`} className="text-sm text-danger">
                  {t("gradebook.error.scoreRangeMax", { max: String(props.maxScore) })}
                </p>
              )}
              <div>
                <label htmlFor={`comment-${r.personId}`} className="sr-only">
                  {t("gradebook.entry.commentFor", { name: r.displayName })}
                </label>
                <input
                  id={`comment-${r.personId}`}
                  className={inputClass}
                  maxLength={500}
                  placeholder={t("gradebook.entry.comment")}
                  value={v.comment}
                  disabled={busy}
                  onChange={(e) => set(r.personId, { comment: e.currentTarget.value })}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => runOp("save")} disabled={busy}>
          {phase === "saving" && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("gradebook.entry.save")}
        </Button>
        <Button onClick={() => setConfirming(true)} disabled={busy || props.rows.length === 0}>
          {phase === "submitting" && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("gradebook.entry.submit")}
        </Button>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label={t("gradebook.entry.submitConfirm")} className="rounded-lg border border-warn/30 bg-warn-50 p-3 text-sm text-ink">
          <p className="mb-2 font-medium">{t("gradebook.entry.submitConfirm")}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => runOp("submit")} autoFocus>
              {t("common.confirm")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
