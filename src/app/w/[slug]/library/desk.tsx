"use client";
// The lending desk: choose a borrower once, then enter or scan copy codes one after another.
// Each loan carries a request key made for that attempt, so a double tap or a retry after a lost
// answer never lends twice. A return is tied to the loan found for the code, for the same reason.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Loader2, WifiOff } from "lucide-react";
import { ActionForm, SubmitButton, TextField, inputClass } from "@/components/form";
import { useLocale, useT } from "@/components/i18n";
import { PersonPicker, type PersonOption } from "@/components/person-picker";
import { Alert, Badge, Card, CardHeader, buttonClass, cx } from "@/components/ui";
import type { ActionResult } from "@/server/errors";
import type { BorrowerView, LendCheck, ReturnResult } from "@/server/services/library";
import { fmtDate } from "../attendance/format";
import { newRequestKey } from "../registration/reasons";
import { borrowerAction, checkLendAction, findBorrowersAction, findReturnAction, lendAction, returnAction } from "./actions";
import { LoanButtons } from "./loan-buttons";
import { DueBadge, ItemLine } from "./parts";

export function LendDesk({ slug, initialPerson, initialCode }: { slug: string; initialPerson: PersonOption | null; initialCode: string }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const codeId = useId();
  const codeRef = useRef<HTMLInputElement>(null);
  const [person, setPerson] = useState(initialPerson);
  const [view, setView] = useState<Omit<BorrowerView, "history"> | null>(null);
  const [revision, setRevision] = useState(0);
  const [code, setCode] = useState(initialCode);
  const [check, setCheck] = useState<LendCheck | null>(null);
  const [key, setKey] = useState<string>(newRequestKey);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [retry, setRetry] = useState<"check" | "lend" | null>(null);
  const [pending, start] = useTransition();
  const personId = person?.person_id;

  // The borrower's current loans; read again after each change.
  useEffect(() => {
    if (!personId) return;
    let current = true;
    borrowerAction(slug, personId)
      .then((r) => {
        if (!current) return;
        if (r.ok) setView(r.data);
        else setError(r.error.message);
      })
      .catch(() => {
        if (current) setError(t("picker.offline"));
      });
    return () => {
      current = false;
    };
  }, [personId, revision, slug, t]);
  const reload = () => setRevision((n) => n + 1);

  const clear = () => {
    setError(null);
    setDone(null);
    setRetry(null);
  };
  const pick = (p: PersonOption | null) => {
    clear();
    setPerson(p);
    setView(null);
    setCheck(null);
    if (p) setTimeout(() => codeRef.current?.focus(), 0);
  };
  const runCheck = () => {
    clear();
    if (!personId) return setError(t("library.error.chooseBorrower"));
    if (!code.trim()) return setError(t("library.desk.enterCode"));
    start(async () => {
      try {
        const r = await checkLendAction(slug, { personId, code });
        if (r.ok) setCheck(r.data);
        else setError(r.error.message);
      } catch {
        setRetry("check");
      }
    });
  };
  const lend = () => {
    if (!personId || !check?.dueOn) return;
    clear();
    const input = { personId, code: check.code, requestKey: key, dueOn: check.dueOn };
    start(async () => {
      let r: Awaited<ReturnType<typeof lendAction>>;
      try {
        r = await lendAction(slug, input);
      } catch {
        // Unknown outcome: keep the same key, so Retry can't lend twice.
        setRetry("lend");
        return;
      }
      setKey(newRequestKey());
      setCheck(null);
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      setDone(t("library.desk.lent", { title: check.title, date: fmtDate(locale, r.data.dueOn) }));
      setCode("");
      codeRef.current?.focus();
      reload();
      router.refresh();
    });
  };

  return (
    <Card>
      <CardHeader title={t("library.desk.lendTitle")} />
      <div className="space-y-4 p-4 sm:p-5">
        <PersonPicker name="personId" label={t("library.desk.borrower")} search={(q) => findBorrowersAction(slug, q)} initial={initialPerson} onPick={pick} />
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            runCheck();
          }}
        >
          <label htmlFor={codeId} className="mb-1 block text-sm font-medium text-ink">
            {t("library.field.code")}
          </label>
          <div className="flex gap-2">
            <input
              ref={codeRef}
              id={codeId}
              value={code}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={`${codeId}-hint`}
              onChange={(e) => {
                setCode(e.target.value);
                setCheck(null);
              }}
              className={cx(inputClass, "min-w-0 flex-1 font-mono")}
            />
            <button type="submit" disabled={pending} className={buttonClass(check && !check.refusal ? "secondary" : "primary")}>
              {pending && !check && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {t("library.desk.check")}
            </button>
          </div>
          <p id={`${codeId}-hint`} className="mt-1 text-xs text-ink-muted">
            {t("library.desk.codeHint")}
          </p>
        </form>

        <div aria-live="polite" className="space-y-3">
          {error && <Alert tone="error">{error}</Alert>}
          {done && <Alert tone="success">{done}</Alert>}
          {check?.refusal && (
            <Alert tone="error" title={t(check.refusal)}>
              {check.title} · {check.code}
            </Alert>
          )}
          {check && !check.refusal && check.dueOn && (
            <div className="rounded-lg border border-brand-100 bg-brand-50 p-3">
              <ItemLine title={check.title} author={check.author} facts={[check.code, check.campus]} />
              <p className="mt-2 text-base font-semibold text-ink">{t("library.loan.due", { date: fmtDate(locale, check.dueOn) })}</p>
              <button type="button" autoFocus disabled={pending} onClick={lend} className={buttonClass("primary", "md", "mt-3 w-full break-words sm:w-auto")}>
                {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
                {t("library.desk.lendTo", { name: person?.display_name })}
              </button>
            </div>
          )}
          {retry && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
              <WifiOff aria-hidden className="h-4 w-4" />
              <span className="flex-1">{t("common.connectionLost")}</span>
              <button type="button" className={buttonClass("secondary", "sm", "min-h-10")} onClick={retry === "lend" ? lend : runCheck}>
                {t("common.retry")}
              </button>
            </div>
          )}
        </div>

        {personId && view && (
          <section aria-label={t("library.desk.theirLoans")} className="border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t("library.desk.theirLoans")}</h3>
              <Badge tone={view.openTotal >= view.limit ? "warn" : "neutral"}>{t("library.desk.ofLimit", { n: view.openTotal, limit: view.limit })}</Badge>
            </div>
            {view.ready.map((h) => (
              <Alert key={h.id} className="mt-3" title={t("library.desk.readyForThem")}>
                {[h.title, h.code, t("library.hold.until", { date: fmtDate(locale, h.ready_until) })].join(" · ")}
              </Alert>
            ))}
            {view.open.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">{t("library.desk.noLoans")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {view.open.map((l) => (
                  <li key={l.id} className="space-y-2 py-3">
                    <ItemLine title={l.title} author={l.author} facts={[l.code]} />
                    <DueBadge dueOn={l.due_on} daysLate={l.days_late} locale={locale} t={t} />
                    <LoanButtons slug={slug} loan={l} onDone={reload} staff />
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/w/${slug}/library/borrowers/${personId}`} className="mt-2 inline-flex min-h-10 items-center text-sm font-medium text-brand-700 hover:underline">
              {t("library.desk.openBorrower")}
            </Link>
          </section>
        )}
      </div>
    </Card>
  );
}

export function ReturnDesk({ slug }: { slug: string }) {
  const t = useT();
  const locale = useLocale();
  const [last, setLast] = useState<ReturnResult | null>(null);
  // The loan found for the code: a retry returns that loan, even if the copy was lent again meanwhile.
  const found = useRef<{ code: string; loanId: string } | null>(null);

  const submit = async (fd: FormData): Promise<ActionResult<unknown>> => {
    setLast(null);
    const code = String(fd.get("code") ?? "").trim();
    if (found.current?.code !== code) {
      found.current = null;
      const f = await findReturnAction(slug, code);
      if (!f.ok) return f;
      found.current = { code, loanId: f.data.loanId };
    }
    // If this throws (no answer), the loan is remembered for the retry.
    const r = await returnAction(slug, found.current!.loanId);
    found.current = null;
    return r;
  };

  return (
    <Card>
      <CardHeader title={t("library.desk.returnTitle")} />
      <div className="space-y-4 p-4 sm:p-5">
        <ActionForm action={submit} resetOnSuccess onSuccess={(d) => setLast(d as ReturnResult)} className="space-y-3">
          <TextField name="code" label={t("library.field.code")} hint={t("library.desk.returnHint")} required autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <SubmitButton>{t("library.desk.return")}</SubmitButton>
        </ActionForm>
        <div aria-live="polite" className="space-y-3">
          {last && (
            <Alert tone="success" title={t("library.desk.returned", { title: last.title })}>
              {[last.code, last.borrower, last.daysLate > 0 && t("library.loan.daysLate", { n: last.daysLate })].filter(Boolean).join(" · ")}
            </Alert>
          )}
          {last?.setAsideFor && (
            <Alert tone="warning" title={t("library.desk.setAside", { name: last.setAsideFor.name })}>
              {t("library.desk.setAsideBody", { date: fmtDate(locale, last.setAsideFor.until) })}
            </Alert>
          )}
        </div>
      </div>
    </Card>
  );
}
