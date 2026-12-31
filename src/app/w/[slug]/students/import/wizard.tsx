"use client";
// CSV import wizard: upload → map columns → preview with row-level explanations → confirm the
// exact rows → results. The file is read in the browser as text; nothing is imported until the
// user confirms. Committing the same job again is safe (the server returns the first result).
import { useId, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, WifiOff, XCircle } from "lucide-react";
import type { ActionResult } from "@/server/errors";
import { useT } from "@/components/i18n";
import { Alert, Badge, Button, Card, CardHeader, buttonClass, cx } from "@/components/ui";
import { commitImportAction, inspectImportAction, previewImportAction } from "./actions";

type Kind = "students" | "employees";
type Msg = { key: string; vars?: Record<string, string | number> };
type Row = { row: number; values: Record<string, string>; status: "valid" | "review" | "error"; messages: Msg[] };
type Inspect = { headers: string[]; mapping: Record<string, string>; rowCount: number; sample: Record<string, string>[] };
type Results = { created?: number; skipped?: { row: number; reason: string }[]; unplaced?: { row: number; reason: string; section: string }[]; committedRows?: number[] };

const MAX_BYTES = 2_000_000; // matches previewImport
const PAGE = 100;

export function ImportWizard({
  slug,
  kind,
  fields,
  directoryHref,
}: {
  slug: string;
  kind: Kind;
  fields: { key: string; required: boolean }[];
  directoryHref: string;
}) {
  const t = useT();
  const uid = useId();
  const [step, setStep] = useState<"upload" | "map" | "preview" | "confirm" | "done">("upload");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [offline, setOffline] = useState<null | (() => void)>(null);
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [job, setJob] = useState<{ id: string; rows: Row[] } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<"all" | "valid" | "review" | "error">("all");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);

  const label = (key: string) => {
    const k = `people.field.${key}`;
    const v = t(k);
    return v === k ? key : v;
  };
  const msg = (m: Msg) => t(m.key, { ...(m.vars ?? {}), ...(m.vars?.field ? { field: label(String(m.vars.field)) } : {}) });

  /** Call a server action; on a lost response show the unsaved state and offer a retry. */
  function call<T>(fn: () => Promise<ActionResult<T>>, onOk: (d: T) => void) {
    const attempt = () => {
      setError(null);
      setFieldErrors({});
      setOffline(null);
      start(async () => {
        let res: ActionResult<T>;
        try {
          res = await fn();
        } catch {
          setOffline(() => attempt);
          return;
        }
        if (!res.ok) {
          setError(res.error.message);
          setFieldErrors(res.error.fields ?? {});
          return;
        }
        onOk(res.data);
      });
    };
    attempt();
  }

  const fd = (o: Record<string, string>) => {
    const f = new FormData();
    f.set("slug", slug);
    f.set("kind", kind);
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  async function onFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError(t("people.import.fileTooBig"));
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    call(
      () => inspectImportAction(fd({ csv: text })) as Promise<ActionResult<Inspect>>,
      (d) => {
        setInspect(d);
        setMapping(d.mapping);
        setStep("map");
      },
    );
  }

  function runPreview() {
    call(
      () => previewImportAction(fd({ csv, mapping: JSON.stringify(mapping) })) as Promise<ActionResult<{ id: string; rows: Row[] }>>,
      (d) => {
        setJob(d);
        // Valid rows are pre-selected; rows needing review need an explicit choice; errors never.
        setSelected(new Set(d.rows.filter((r) => r.status === "valid").map((r) => r.row)));
        setFilter("all");
        setPage(1);
        setStep("preview");
      },
    );
  }

  function commit() {
    if (!job) return;
    const rows = [...selected].sort((a, b) => a - b);
    call(
      () => commitImportAction(fd({ jobId: job.id, rows: JSON.stringify(rows) })) as Promise<ActionResult<Results>>,
      (d) => {
        setResults(d);
        setStep("done");
      },
    );
  }

  const counts = useMemo(() => {
    const c = { valid: 0, review: 0, error: 0 };
    for (const r of job?.rows ?? []) c[r.status]++;
    return c;
  }, [job]);
  const selectedReview = useMemo(() => (job?.rows ?? []).filter((r) => r.status === "review" && selected.has(r.row)).length, [job, selected]);
  const visible = (job?.rows ?? []).filter((r) => filter === "all" || r.status === filter);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const pageRows = visible.slice((page - 1) * PAGE, page * PAGE);
  const idKey = kind === "students" ? "studentNumber" : "employeeNumber";
  const stepIndex = { upload: 1, map: 2, preview: 3, confirm: 4, done: 5 }[step];
  const stepNames = [t("people.import.stepUpload"), t("people.import.stepMap"), t("people.import.stepPreview"), t("people.import.stepConfirm"), t("people.import.stepDone")];

  const toggle = (row: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(row);
      else n.delete(row);
      return n;
    });

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label={t("people.import.steps")}>
        {stepNames.map((n, i) => (
          <li
            key={n}
            aria-current={i + 1 === stepIndex ? "step" : undefined}
            className={cx(
              "rounded-full border px-3 py-1",
              i + 1 === stepIndex ? "border-brand-700 bg-brand-50 font-semibold text-brand-800" : i + 1 < stepIndex ? "border-line bg-card text-ink" : "border-line bg-card text-ink-muted",
            )}
          >
            {i + 1}. {n}
          </li>
        ))}
      </ol>

      {error && (
        <Alert tone="error">
          {error}
          {Object.entries(fieldErrors).length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {Object.entries(fieldErrors).map(([k, v]) => (
                <li key={k}>{k.startsWith("map.") ? `${label(k.slice(4))}: ${v}` : v}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {offline && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
          <WifiOff aria-hidden className="h-4 w-4" />
          <span className="flex-1">{t("common.connectionLost")}</span>
          <button type="button" className={buttonClass("secondary", "sm")} onClick={() => offline()}>
            {t("common.retry")}
          </button>
        </div>
      )}
      {pending && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          {t("people.import.working")}
        </p>
      )}

      {step === "upload" && (
        <Card>
          <CardHeader title={t("people.import.uploadTitle")} description={t("people.import.uploadIntro")} />
          <div className="space-y-4 p-4 sm:p-5">
            <div>
              <label htmlFor={`${uid}-file`} className="mb-1 block text-sm font-medium text-ink">
                {t("people.import.chooseFile")}
              </label>
              <input
                id={`${uid}-file`}
                type="file"
                accept=".csv,text/csv"
                disabled={pending}
                aria-describedby={`${uid}-file-hint`}
                onChange={(e) => onFile(e.target.files?.[0])}
                className="block min-h-11 w-full rounded-lg border border-line bg-card p-2 text-sm file:mr-3 file:min-h-9 file:rounded-md file:border-0 file:bg-action file:px-3 file:text-sm file:font-medium file:text-white"
              />
              <p id={`${uid}-file-hint`} className="mt-1 text-xs text-ink-muted">
                {t("people.import.fileHint")}
              </p>
            </div>
            <div className="rounded-lg bg-surface-2 p-4 text-sm">
              <p className="font-medium">{t("people.import.templateTitle")}</p>
              <p className="mt-1 text-ink-muted">{t("people.import.templateBody")}</p>
              <a href={`/api/w/${slug}/people/template/${kind}`} className={cx(buttonClass("secondary", "sm"), "mt-3")} download>
                <Download aria-hidden className="h-4 w-4" />
                {t("people.import.downloadTemplate")}
              </a>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-muted">
              <li>{t("people.import.ruleIds")}</li>
              <li>{t("people.import.ruleNames")}</li>
              <li>{t("people.import.ruleDates")}</li>
              <li>{t("people.import.ruleNothingYet")}</li>
            </ul>
          </div>
        </Card>
      )}

      {step === "map" && inspect && (
        <Card>
          <CardHeader title={t("people.import.mapTitle")} description={t("people.import.mapIntro", { file: fileName, count: inspect.rowCount })} />
          <div className="space-y-5 p-4 sm:p-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((f) => {
                const id = `${uid}-map-${f.key}`;
                const err = fieldErrors[`map.${f.key}`];
                return (
                  <div key={f.key}>
                    <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
                      {label(f.key)}
                      {f.required ? (
                        <span className="text-danger" aria-hidden>
                          {" "}
                          *
                        </span>
                      ) : (
                        <span className="ml-1 text-xs font-normal text-ink-muted">({t("common.optional")})</span>
                      )}
                    </label>
                    <select
                      id={id}
                      required={f.required}
                      aria-invalid={!!err}
                      value={mapping[f.key] ?? ""}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                      className="block min-h-11 w-full rounded-lg border border-line bg-card px-3 py-2 text-base text-ink aria-[invalid=true]:border-danger sm:text-sm"
                    >
                      <option value="">{t("people.import.notImported")}</option>
                      {inspect.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                    {err && <p className="mt-1 text-sm text-danger">{err}</p>}
                  </div>
                );
              })}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t("people.import.sampleTitle")}</h3>
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[480px] text-left text-sm">
                  <caption className="sr-only">{t("people.import.sampleTitle")}</caption>
                  <thead>
                    <tr>
                      {inspect.headers.map((h) => (
                        <th key={h} scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {inspect.sample.map((r, i) => (
                      <tr key={i}>
                        {inspect.headers.map((h) => (
                          <td key={h} className="border-b border-line px-3 py-2 align-top">
                            {r[h]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={runPreview} disabled={pending}>
                {t("people.import.checkRows")}
              </Button>
              <Button variant="secondary" onClick={() => setStep("upload")} disabled={pending}>
                {t("people.import.chooseAnother")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {step === "preview" && job && (
        <Card>
          <CardHeader title={t("people.import.previewTitle")} description={t("people.import.previewIntro")} />
          <div className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("people.import.filterRows")}>
              {(
                [
                  ["all", t("people.import.filterAll", { count: job.rows.length })],
                  ["valid", t("people.import.filterValid", { count: counts.valid })],
                  ["review", t("people.import.filterReview", { count: counts.review })],
                  ["error", t("people.import.filterError", { count: counts.error })],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={filter === k}
                  onClick={() => {
                    setFilter(k);
                    setPage(1);
                  }}
                  className={cx(buttonClass(filter === k ? "navy" : "secondary", "sm"))}
                >
                  {l}
                </button>
              ))}
            </div>
            {counts.review > 0 && <Alert tone="warning">{t("people.import.reviewNote")}</Alert>}
            {counts.error + counts.review > 0 && (
              <a href={`/api/w/${slug}/people/import/${job.id}/errors`} className={buttonClass("secondary", "sm")} download>
                <Download aria-hidden className="h-4 w-4" />
                {t("people.import.downloadErrors")}
              </a>
            )}
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[640px] text-left text-sm">
                <caption className="sr-only">{t("people.import.previewTitle")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="w-12 border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      <span className="sr-only">{t("people.import.include")}</span>
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      {t("people.import.row")}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      {t("common.status")}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      {label(idKey)}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      {label("displayName")}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-3 py-2 text-xs font-semibold">
                      {t("people.import.explanation")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => {
                    const cbId = `${uid}-row-${r.row}`;
                    return (
                      <tr key={r.row} className={r.status === "error" ? "bg-danger-50/40" : r.status === "review" ? "bg-warn-50/40" : undefined}>
                        <td className="border-b border-line px-3 py-2 align-top">
                          <input
                            id={cbId}
                            type="checkbox"
                            className="h-5 w-5 accent-brand-700"
                            disabled={r.status === "error"}
                            checked={selected.has(r.row)}
                            onChange={(e) => toggle(r.row, e.target.checked)}
                            aria-label={t("people.import.includeRow", { row: r.row })}
                          />
                        </td>
                        <td className="border-b border-line px-3 py-2 align-top tabular-nums">{r.row}</td>
                        <td className="border-b border-line px-3 py-2 align-top">
                          {r.status === "valid" ? (
                            <Badge tone="ok" icon={CheckCircle2}>
                              {t("people.import.status.valid")}
                            </Badge>
                          ) : r.status === "review" ? (
                            <Badge tone="warn" icon={AlertTriangle}>
                              {t("people.import.status.review")}
                            </Badge>
                          ) : (
                            <Badge tone="danger" icon={XCircle}>
                              {t("people.import.status.error")}
                            </Badge>
                          )}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-top font-mono text-xs">{r.values[idKey]}</td>
                        <td className="border-b border-line px-3 py-2 align-top">
                          {r.values.displayName}
                          {r.values.localName && (
                            <span className="block text-ink-muted" lang="km">
                              {r.values.localName}
                            </span>
                          )}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-top">
                          {r.messages.length ? (
                            <ul className="space-y-0.5">
                              {r.messages.map((m, i) => (
                                <li key={i}>{msg(m)}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-ink-muted">{t("people.import.readyToImport")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-ink-muted">{t("people.pagination.pageOf", { page, pages })}</p>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    {t("common.previous")}
                  </Button>
                  <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    {t("common.next")}
                  </Button>
                </div>
              </div>
            )}
            <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-card px-4 py-3 sm:-mx-5 sm:px-5">
              <p className="flex-1 text-sm font-medium" aria-live="polite">
                {t("people.import.selectedCount", { count: selected.size })}
              </p>
              <Button variant="secondary" onClick={() => setStep("map")}>
                {t("common.back")}
              </Button>
              <Button onClick={() => setStep("confirm")} disabled={selected.size === 0}>
                {t("common.continue")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {step === "confirm" && job && (
        <Card>
          <CardHeader title={t("people.import.confirmTitle")} />
          <div className="space-y-4 p-4 sm:p-5">
            <p className="text-base font-medium">{t("people.import.confirmExact", { count: selected.size })}</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>{t("people.import.confirmValid", { count: selected.size - selectedReview })}</li>
              {selectedReview > 0 && <li>{t("people.import.confirmReview", { count: selectedReview })}</li>}
              <li>{t("people.import.confirmSkipped", { count: job.rows.length - selected.size })}</li>
            </ul>
            <p className="text-sm text-ink-muted">{t("people.import.confirmSafe")}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={commit} disabled={pending}>
                {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
                <FileUp aria-hidden className="h-4 w-4" />
                {t("people.import.importRows", { count: selected.size })}
              </Button>
              <Button variant="secondary" onClick={() => setStep("preview")} disabled={pending}>
                {t("common.back")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {step === "done" && results && job && (
        <Card>
          <CardHeader title={t("people.import.doneTitle")} />
          <div className="space-y-4 p-4 sm:p-5">
            <Alert tone="success">{t("people.import.created", { count: results.created ?? 0 })}</Alert>
            {(results.skipped?.length ?? 0) > 0 && (
              <Alert tone="warning" title={t("people.import.skippedTitle", { count: results.skipped!.length })}>
                <ul className="list-disc pl-5">
                  {results.skipped!.map((s) => (
                    <li key={s.row}>{t("people.import.skippedRow", { row: s.row, reason: t(s.reason, { id: job.rows.find((r) => r.row === s.row)?.values[idKey] ?? "" }) })}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {(results.unplaced?.length ?? 0) > 0 && (
              <Alert tone="warning" title={t("people.import.unplacedTitle", { count: results.unplaced!.length })}>
                <ul className="list-disc pl-5">
                  {results.unplaced!.map((s) => (
                    <li key={s.row}>{t("people.import.skippedRow", { row: s.row, reason: t(s.reason, { section: s.section }) })}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {counts.error + counts.review > 0 && (
              <a href={`/api/w/${slug}/people/import/${job.id}/errors`} className={buttonClass("secondary", "sm")} download>
                <Download aria-hidden className="h-4 w-4" />
                {t("people.import.downloadErrors")}
              </a>
            )}
            <div className="flex flex-wrap gap-2">
              <Link href={directoryHref} className={buttonClass("primary")}>
                {t("people.import.viewDirectory")}
              </Link>
              <Button
                variant="secondary"
                onClick={() => {
                  setStep("upload");
                  setJob(null);
                  setInspect(null);
                  setCsv("");
                  setResults(null);
                  setSelected(new Set());
                }}
              >
                {t("people.import.another")}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
