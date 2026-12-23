"use client";
// Bill a plan: choose learners → check the preview → issue. The server computes the preview and
// computes it again when issuing; if anything changed in between, the new preview is shown instead.
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, CheckCircle2, Loader2, Plus, Receipt, UserMinus, WifiOff, X } from "lucide-react";
import { inputClass } from "@/components/form";
import { useLocale, useT } from "@/components/i18n";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, LinkButton, buttonClass } from "@/components/ui";
import { intlLocale } from "@/lib/i18n";
import type { ActionResult } from "@/server/errors";
import type { BatchPreview, BatchResult, BatchRow, BillableStudent } from "@/server/services/fees";
import { LearnerLine, Money, fmtDate } from "../../../invoices/ui";
import { newKey } from "../../../invoices/fields";
import { findBillableAction, issueBatchAction, previewBatchAction } from "../../actions";

type Opt = { value: string; label: string };

export function BillWizard({ slug, planId, max, programId, sections, programs }: { slug: string; planId: string; max: number; programId: string; sections: Opt[]; programs: Opt[] }) {
  const t = useT();
  const locale = intlLocale(useLocale());
  const ids = { section: useId(), program: useId(), q: useId() };
  const [pending, start] = useTransition();
  const [requestKey, setRequestKey] = useState(newKey);
  const [section, setSection] = useState("");
  const [program, setProgram] = useState(programId);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<BillableStudent[] | null>(null);
  const [chosen, setChosen] = useState<Map<string, BillableStudent>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<BatchResult | null>(null);

  const step = done ? "done" : preview ? "preview" : "choose";
  const top = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    // Move focus to the new step so keyboard and screen reader users start at its heading.
    if (first.current) first.current = false;
    else top.current?.focus();
  }, [step]);

  /** Runs a server action; a lost connection offers a retry of exactly the same request. */
  function call<T>(fn: () => Promise<ActionResult<T>>, onOk: (data: T) => void, onFail?: (e: Extract<ActionResult<T>, { ok: false }>["error"]) => void) {
    setError(null);
    setNotice(null);
    setRetry(null);
    start(async () => {
      let r: ActionResult<T>;
      try {
        r = await fn();
      } catch {
        setRetry(() => () => call(fn, onOk, onFail));
        return;
      }
      if (r.ok) onOk(r.data);
      else {
        setError(r.error.message);
        onFail?.(r.error);
      }
    });
  }

  const add = (list: BillableStudent[]) => {
    const next = new Map(chosen);
    for (const s of list) next.set(s.person_id, s);
    setChosen(next);
    setNotice(t("fees.bill.added", { count: next.size - chosen.size, total: next.size }));
  };
  const addGroup = (filter: { sectionId?: string; programId?: string }) =>
    call(
      () => findBillableAction(slug, filter),
      (list) => (list.length > max ? setError(t("fees.error.tooManyLearners")) : list.length === 0 ? setNotice(t("fees.bill.groupEmpty")) : add(list)),
    );
  const loadPreview = () => call(() => previewBatchAction(slug, planId, [...chosen.keys()]), setPreview);
  const issue = () => {
    setConfirming(false);
    const input = { planId, personIds: preview!.rows.map((r) => r.student.person_id), previewHash: preview!.hash, requestKey };
    call(
      () => issueBatchAction(slug, input),
      setDone,
      (e) => {
        if (!e.data?.stale) return;
        start(async () => {
          const again = await previewBatchAction(slug, planId, input.personIds).catch(() => null);
          if (again?.ok) setPreview(again.data);
          else setPreview(null);
        });
      },
    );
  };

  const messages = (
    <div aria-live="polite" className="space-y-3 empty:hidden">
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {retry && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
          <WifiOff aria-hidden className="h-4 w-4" />
          <span className="min-w-0 flex-1 basis-48">{t("common.connectionLost")}</span>
          <Button variant="secondary" disabled={pending} onClick={retry}>
            {t("common.retry")}
          </Button>
        </div>
      )}
    </div>
  );

  if (done)
    return (
      <Card>
        <div ref={top} tabIndex={-1}>
          <CardHeader title={t("fees.bill.doneTitle")} />
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <Alert tone="success">
            {t("fees.bill.doneBody", { count: done.issued, first: done.firstNumber, last: done.lastNumber })}
            {done.skipped > 0 && ` ${t("fees.bill.doneSkipped", { count: done.skipped })}`}
          </Alert>
          {done.repeated && <Alert tone="info">{t("fees.bill.doneRepeated")}</Alert>}
          <div className="flex flex-wrap gap-2">
            <LinkButton href={`/w/${slug}/finance/invoices?plan=${planId}&filter=all`}>{t("fees.plan.showInvoices")}</LinkButton>
            <Button
              variant="secondary"
              onClick={() => {
                // A new batch is a new request.
                setRequestKey(newKey());
                setChosen(new Map());
                setFound(null);
                setPreview(null);
                setDone(null);
              }}
            >
              {t("fees.bill.more")}
            </Button>
          </div>
        </div>
      </Card>
    );

  if (preview)
    return (
      <Card>
        <div ref={top} tabIndex={-1}>
          <CardHeader title={t("fees.preview.title")} description={t("fees.preview.nothingYet")} />
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          {messages}
          <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
            {(
              [
                [t("fees.bill.toBill"), preview.toBill],
                [t("fees.bill.alreadyBilled"), preview.alreadyBilled],
                [t("fees.bill.inactive"), preview.inactive],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-line p-3">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{v}</dd>
              </div>
            ))}
            <div className="rounded-lg border border-line p-3">
              <dt className="text-ink-muted">{t("fees.bill.batchTotal")}</dt>
              <dd className="mt-0.5 text-lg font-semibold text-ink">
                <Money minor={preview.totalMinor} currency={preview.currency} />
              </dd>
            </div>
          </dl>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {preview.rows.map((r) => (
              <li key={r.student.person_id} className="p-3 sm:px-4">
                <PreviewRow row={r} currency={preview.currency} classes={chosen.get(r.student.person_id)?.classes ?? null} slug={slug} locale={locale} />
              </li>
            ))}
          </ul>
          {confirming ? (
            <div role="alertdialog" aria-label={t("fees.bill.confirm", { count: preview.toBill })} className="rounded-lg border border-warn/30 bg-warn-50 p-3 text-sm text-ink">
              <p className="mb-2 font-medium">{t("fees.bill.confirm", { count: preview.toBill })}</p>
              <div className="flex flex-wrap gap-2">
                <Button autoFocus onClick={issue}>
                  {t("common.confirm")}
                </Button>
                <Button variant="secondary" onClick={() => setConfirming(false)}>
                  {t("common.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending || preview.toBill === 0} onClick={() => setConfirming(true)}>
                {pending ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Receipt aria-hidden className="h-4 w-4" />}
                {t("fees.bill.issue", { count: preview.toBill })}
              </Button>
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setRetry(null);
                  setPreview(null);
                }}
              >
                <ArrowLeft aria-hidden className="h-4 w-4" />
                {t("fees.bill.changeLearners")}
              </Button>
            </div>
          )}
        </div>
      </Card>
    );

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <div ref={top} tabIndex={-1}>
          <CardHeader title={t("fees.bill.chooseTitle")} description={t("fees.bill.chooseIntro", { max })} />
        </div>
        <div className="space-y-5 p-4 sm:p-5">
          {messages}
          {(
            [
              { id: ids.section, label: t("fees.bill.byClass"), value: section, set: setSection, options: sections, go: () => addGroup({ sectionId: section }) },
              { id: ids.program, label: t("fees.bill.byProgram"), value: program, set: setProgram, options: programs, go: () => addGroup({ programId: program }) },
            ] as const
          ).map((g) => (
            <div key={g.id} className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-52">
                <label htmlFor={g.id} className="mb-1 block text-sm font-medium text-ink">
                  {g.label}
                </label>
                <select id={g.id} value={g.value} onChange={(e) => g.set(e.target.value)} className={inputClass}>
                  <option value="">{t("fees.bill.choose")}</option>
                  {g.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <Button variant="secondary" disabled={pending || !g.value} onClick={g.go}>
                <Plus aria-hidden className="h-4 w-4" />
                {t("fees.bill.addAll")}
              </Button>
            </div>
          ))}
          <form
            role="search"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) call(() => findBillableAction(slug, { q }), setFound);
            }}
          >
            <div className="min-w-0 flex-1 basis-52">
              <label htmlFor={ids.q} className="mb-1 block text-sm font-medium text-ink">
                {t("fees.searchLearner")}
              </label>
              <input id={ids.q} type="search" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} className={inputClass} />
            </div>
            <button type="submit" disabled={pending} className={buttonClass("secondary")}>
              {t("common.search")}
            </button>
          </form>
          {found &&
            (found.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("fees.noLearnerFound")}</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {found.map((s) => (
                  <li key={s.person_id} className="flex items-center justify-between gap-2 p-3">
                    <LearnerLine student={s} extra={s.classes} />
                    <Button variant="secondary" className="shrink-0" disabled={chosen.has(s.person_id)} aria-label={t("fees.bill.addOne", { name: s.display_name })} onClick={() => add([s])}>
                      {chosen.has(s.person_id) ? t("fees.bill.isChosen") : t("common.add")}
                    </Button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </Card>
      <Card>
        <CardHeader
          title={t("fees.bill.chosen", { count: chosen.size })}
          actions={
            chosen.size > 0 ? (
              <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setChosen(new Map())}>
                {t("fees.bill.clear")}
              </Button>
            ) : undefined
          }
        />
        {chosen.size === 0 ? (
          <EmptyState title={t("fees.bill.noneChosen")} body={t("fees.bill.noneChosenBody")} />
        ) : (
          <>
            <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto" tabIndex={0} aria-label={t("fees.bill.chosen", { count: chosen.size })}>
              {[...chosen.values()].map((s) => (
                <li key={s.person_id} className="flex items-center justify-between gap-2 px-4 py-2 sm:px-5">
                  <LearnerLine student={s} extra={[s.classes, s.status === "active" ? null : t(`fees.studentStatus.${s.status}`)].filter(Boolean).join(" · ")} />
                  <button
                    type="button"
                    className={buttonClass("ghost", "md", "w-11 shrink-0 px-0")}
                    aria-label={t("fees.bill.removeOne", { name: s.display_name })}
                    onClick={() => {
                      const next = new Map(chosen);
                      next.delete(s.person_id);
                      setChosen(next);
                    }}
                  >
                    <X aria-hidden className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="space-y-3 border-t border-line p-4 sm:px-5">
              {chosen.size > max && <Alert tone="warning">{t("fees.error.tooManyLearners")}</Alert>}
              <Button disabled={pending || chosen.size > max} onClick={loadPreview}>
                {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
                {t("fees.preview.show")}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function PreviewRow({ row, currency, classes, slug, locale }: { row: BatchRow; currency: string; classes: string | null; slug: string; locale: string }) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <LearnerLine student={row.student} extra={classes} />
        </div>
        {row.outcome === "bill" ? (
          <Money minor={row.totalMinor} currency={currency} className="font-semibold text-ink" />
        ) : row.outcome === "already_billed" ? (
          <span className="flex flex-col items-end gap-1">
            <Badge tone="navy" icon={CheckCircle2}>
              {t("fees.bill.outcomeBilled")}
            </Badge>
            {row.existing && (
              <Link href={`/w/${slug}/finance/invoices/${row.existing.id}`} className="inline-flex min-h-10 items-center text-sm text-brand-800 hover:underline">
                {row.existing.number}
              </Link>
            )}
          </span>
        ) : (
          <Badge tone="neutral" icon={row.student.status === "withdrawn" ? UserMinus : Ban}>
            {t("fees.bill.outcomeInactive", { status: t(`fees.studentStatus.${row.student.status}`) })}
          </Badge>
        )}
      </div>
      {row.outcome === "bill" && (
        <>
          {row.skippedAwards.length > 0 && <p className="mt-1 text-sm text-warn">{t("fees.preview.skippedBody", { names: row.skippedAwards.join(", ") })}</p>}
          <details className="mt-1 text-sm">
            <summary className="flex min-h-10 cursor-pointer items-center text-brand-800">
              {row.lines.some((l) => l.kind === "scholarship") ? t("fees.bill.showLinesScholarship") : t("fees.bill.showLines")}
            </summary>
            <ul className="space-y-1 pb-2">
              {row.lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {l.description}
                    {l.kind === "scholarship" && <span className="text-ink-muted"> ({t("fees.lines.scholarship")})</span>}
                  </span>
                  <Money minor={l.amountMinor} currency={currency} />
                </li>
              ))}
            </ul>
            <p className="font-medium text-ink">{t("fees.schedule.title")}</p>
            <ul className="space-y-1 pb-1">
              {row.installments.map((s) => (
                <li key={s.dueDate} className="flex justify-between gap-3">
                  <span>{fmtDate(s.dueDate, locale)}</span>
                  <Money minor={s.amountMinor} currency={currency} />
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </>
  );
}
