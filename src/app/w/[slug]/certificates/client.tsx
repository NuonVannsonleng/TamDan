"use client";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Award, CheckCircle2, CircleSlash, Loader2, Printer, WifiOff } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, inputClass, useFormState } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { useT } from "@/components/i18n";
import { Alert, Card, CardHeader, buttonClass, cx } from "@/components/ui";
import type { ActionResult } from "@/server/errors";
import type { CertificateTemplate, IssuePreview, IssueResult, Recipient } from "@/server/services/certificates";
import type { Locale } from "@/lib/i18n";
import { findRecipientAction, issueAction, previewIssueAction, previewReissueAction, reissueAction, saveTemplateAction, type IssueTarget } from "./actions";
import { CertificateSheet, type SheetLabels } from "./sheet";
import type { TemplateSample } from "./templates/form-props";
import { PLACEHOLDERS, fillWording, hasUnknownPlaceholder } from "./wording";

type Sheets = Record<Locale, { labels: SheetLabels; date: string }>;
type Option = { value: string; label: string };

export function PrintCertificate() {
  const t = useT();
  return (
    <button type="button" className={buttonClass("primary")} onClick={() => window.print()}>
      <Printer aria-hidden className="h-4 w-4" />
      {t("certificates.print")}
    </button>
  );
}

// ───────────── Template form with live preview ─────────────

export function TemplateForm({
  slug,
  institution,
  template,
  requestKey,
  samples,
  defaultLanguage,
}: {
  slug: string;
  institution: string;
  template?: CertificateTemplate;
  requestKey?: string;
  samples: Record<Locale, TemplateSample>;
  defaultLanguage: Locale;
}) {
  const t = useT();
  const [key] = useState(requestKey);
  const [language, setLanguage] = useState<Locale>(template?.language ?? defaultLanguage);
  const [title, setTitle] = useState(template?.title ?? "");
  const [body, setBody] = useState(template?.body ?? "");
  const [signatoryName, setSignatoryName] = useState(template?.signatory_name ?? "");
  const [signatoryTitle, setSignatoryTitle] = useState(template?.signatory_title ?? "");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const sample = samples[language];
  const unknown = hasUnknownPlaceholder(body);
  const insert = (p: string) => {
    const el = bodyRef.current;
    const from = el?.selectionStart ?? body.length;
    const to = el?.selectionEnd ?? body.length;
    setBody(`${body.slice(0, from)}{${p}}${body.slice(to)}`);
    el?.focus();
  };
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card className="p-4 sm:p-5">
        <ActionForm action={saveTemplateAction} redirectTo={`/w/${slug}/certificates/templates`} className="space-y-4">
          <input type="hidden" name="slug" value={slug} />
          {key && <input type="hidden" name="requestKey" value={key} />}
          {template && <input type="hidden" name="templateId" value={template.id} />}
          <TextField name="name" label={t("certificates.template.name")} hint={t("certificates.template.nameHint")} required maxLength={120} defaultValue={template?.name} />
          <SelectField
            name="language"
            label={t("certificates.template.language")}
            required
            options={(["en", "km"] as const).map((l) => ({ value: l, label: t(`lang.${l}`) }))}
            value={language}
            onChange={(e) => setLanguage(e.target.value as Locale)}
          />
          {!template && !title && !body && (
            <div className="rounded-lg border border-line bg-surface p-3 text-sm">
              <p className="text-ink-muted">{t("certificates.example.hint")}</p>
              <button
                type="button"
                className={buttonClass("secondary", "md", "mt-2")}
                onClick={() => {
                  setTitle(sample.example.title);
                  setBody(sample.example.body);
                }}
              >
                {t("certificates.example.use")}
              </button>
            </div>
          )}
          <TextField name="title" label={t("certificates.template.heading")} required maxLength={120} lang={language} value={title} onChange={(e) => setTitle(e.target.value)} />
          <BodyField bodyRef={bodyRef} language={language} value={body} onChange={setBody} unknown={unknown} />
          <div>
            <p className="mb-2 text-sm font-medium text-ink">{t("certificates.template.insert")}</p>
            <ul className="flex flex-wrap gap-2">
              {PLACEHOLDERS.map((p) => (
                <li key={p}>
                  <button type="button" onClick={() => insert(p)} className={buttonClass("secondary")}>
                    <code className="text-xs">{`{${p}}`}</code>
                    {t(`certificates.placeholder.${p}`)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="signatoryName" label={t("certificates.template.signatoryName")} maxLength={120} lang={language} value={signatoryName} onChange={(e) => setSignatoryName(e.target.value)} />
            <TextField name="signatoryTitle" label={t("certificates.template.signatoryTitle")} maxLength={120} lang={language} value={signatoryTitle} onChange={(e) => setSignatoryTitle(e.target.value)} />
          </div>
          <SubmitButton>{t("common.save")}</SubmitButton>
        </ActionForm>
      </Card>
      <section aria-labelledby="tpl-preview" className="min-w-0">
        <h2 id="tpl-preview" className="text-base font-semibold text-ink">
          {t("certificates.preview.title")}
        </h2>
        <p className="mb-3 text-sm text-ink-muted">{t("certificates.preview.sample")}</p>
        <CertificateSheet
          institution={institution}
          heading={title || "—"}
          name={sample.values.name}
          body={fillWording(body, sample.values)}
          signatoryName={signatoryName.trim() || null}
          signatoryTitle={signatoryTitle.trim() || null}
          language={language}
          number={sample.values.number}
          date={sample.values.date}
          checkUrl={null}
          labels={sample.labels}
        />
      </section>
    </div>
  );
}

function BodyField({ bodyRef, language, value, onChange, unknown }: { bodyRef: RefObject<HTMLTextAreaElement | null>; language: Locale; value: string; onChange: (v: string) => void; unknown: boolean }) {
  const t = useT();
  const id = useId();
  const { fields } = useFormState();
  const error = unknown ? t("certificates.error.unknownPlaceholder") : fields.body;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {t("certificates.template.body")}
        <span className="text-danger" aria-hidden>
          {" "}
          *
        </span>
      </label>
      <textarea
        ref={bodyRef}
        id={id}
        name="body"
        lang={language}
        required
        rows={6}
        maxLength={1200}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={`${id}-h`}
        className={cx(inputClass, "min-h-32")}
      />
      <p id={`${id}-h`} className={cx("mt-1", error ? "text-sm text-danger" : "text-xs text-ink-muted")}>
        {error ?? t("certificates.template.bodyHint")}
      </p>
    </div>
  );
}

// ───────────── Preview, then issue ─────────────

/** Runs an issuing action. A lost answer keeps the same request key, so trying again is safe. */
function useIssuing<T>(onDone: (d: T) => void) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ offline: boolean; text: string } | null>(null);
  const go = async (fn: () => Promise<ActionResult<T>>) => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await fn();
      if (r.ok) onDone(r.data);
      else setProblem({ offline: false, text: r.error.message });
    } catch {
      setProblem({ offline: true, text: t("certificates.issue.offline") });
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, go, clear: () => setProblem(null) };
}

function Problem({ p }: { p: { offline: boolean; text: string } | null }) {
  if (!p) return null;
  return p.offline ? (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
      <WifiOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      {p.text}
    </div>
  ) : (
    <Alert tone="error">{p.text}</Alert>
  );
}

function PreviewSheet({ institution, preview, row, sheets }: { institution: string; preview: IssuePreview; row: Recipient; sheets: Sheets }) {
  const s = sheets[preview.language];
  return (
    <CertificateSheet
      institution={institution}
      heading={preview.heading}
      name={row.name}
      body={row.body}
      signatoryName={preview.signatory_name}
      signatoryTitle={preview.signatory_title}
      language={preview.language}
      number="CERT-••••••"
      date={s.date}
      checkUrl={null}
      labels={s.labels}
    />
  );
}

interface WizardOptions {
  templates: { id: string; name: string; needsEvent: boolean; needsProgramme: boolean }[];
  sections: Option[];
  events: Option[];
  programmes: Option[];
}
type Previewed = { target: IssueTarget; preview: IssuePreview; requestKey: string };

export function IssueWizard({ slug, institution, eventsOn, options, sheets }: { slug: string; institution: string; eventsOn: boolean; options: WizardOptions; sheets: Sheets }) {
  const t = useT();
  const [templateId, setTemplateId] = useState(options.templates[0].id);
  const [target, setTarget] = useState<"person" | "section" | "event">("person");
  const [previewed, setPreviewed] = useState<Previewed | null>(null);
  const [result, setResult] = useState<IssueResult | null>(null);
  const [round, setRound] = useState(0);
  const template = options.templates.find((x) => x.id === templateId)!;
  const stepRef = useRef<HTMLDivElement>(null);
  const moved = previewed !== null || result !== null;
  useEffect(() => {
    if (moved) stepRef.current?.focus();
  }, [moved, result]);

  if (result)
    return (
      <div ref={stepRef} tabIndex={-1} className="outline-none">
        <Done
          slug={slug}
          result={result}
          again={() => {
            setResult(null);
            setPreviewed(null);
            setRound((n) => n + 1);
          }}
        />
      </div>
    );

  const targets = eventsOn ? (["person", "section", "event"] as const) : (["person", "section"] as const);
  const eventNeeded = target === "event" || template.needsEvent;
  return (
    <div>
      {/* Hidden, not removed, during the preview: going back keeps every choice. */}
      <Card className={cx("p-4 sm:p-5", previewed && "hidden")}>
        <ActionForm key={round} action={previewIssueAction} refresh={false} onSuccess={(d) => setPreviewed(d as Previewed)} className="space-y-5">
          <input type="hidden" name="slug" value={slug} />
          <SelectField
            name="templateId"
            label={t("certificates.field.template")}
            required
            options={options.templates.map((x) => ({ value: x.id, label: x.name }))}
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
          />
          <fieldset className="min-w-0">
            <legend className="mb-1 text-sm font-medium text-ink">{t("certificates.issue.to")}</legend>
            <div className="flex flex-wrap gap-2">
              {targets.map((k) => (
                <label
                  key={k}
                  className={cx(
                    "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm",
                    target === k ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink",
                  )}
                >
                  <input type="radio" name="target" value={k} checked={target === k} onChange={() => setTarget(k)} className="h-4 w-4 accent-brand-700" />
                  {t(`certificates.issue.target.${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {target === "person" && <PersonPicker name="personId" label={t("certificates.issue.person")} search={(q) => findRecipientAction(slug, q)} />}
          {target === "section" && (
            <SelectField name="sectionId" label={t("certificates.issue.section")} hint={t("certificates.issue.sectionHint")} required placeholder={t("certificates.issue.choose")} options={options.sections} />
          )}
          {eventNeeded &&
            (!eventsOn ? (
              <Alert tone="warning">{t("certificates.issue.eventsOff")}</Alert>
            ) : options.events.length === 0 ? (
              <Alert tone="warning">{t("certificates.issue.noEvents")}</Alert>
            ) : (
              <SelectField
                name="eventId"
                label={t("certificates.field.event")}
                hint={t(target === "event" ? "certificates.issue.eventHint" : "certificates.issue.eventNamed")}
                required
                placeholder={t("certificates.issue.choose")}
                options={options.events}
              />
            ))}
          {template.needsProgramme && (
            <SelectField
              name="programId"
              label={t("certificates.field.programme")}
              hint={t(target === "section" ? "certificates.issue.programmeClass" : "certificates.issue.programmeHint")}
              required={target !== "section"}
              placeholder={target === "section" ? t("certificates.issue.programmeOfClass") : t("certificates.issue.choose")}
              options={options.programmes}
            />
          )}
          <SubmitButton>{t("certificates.issue.preview")}</SubmitButton>
        </ActionForm>
      </Card>
      {previewed && (
        <div ref={stepRef} tabIndex={-1} className="outline-none">
          <Confirm key={previewed.requestKey} slug={slug} institution={institution} data={previewed} sheets={sheets} back={() => setPreviewed(null)} onDone={setResult} />
        </div>
      )}
    </div>
  );
}

function Confirm({ slug, institution, data, sheets, back, onDone }: { slug: string; institution: string; data: Previewed; sheets: Sheets; back: () => void; onDone: (r: IssueResult) => void }) {
  const t = useT();
  const { target, preview, requestKey } = data;
  const ready = preview.rows.filter((r) => r.state === "ready");
  const others = preview.rows.filter((r) => r.state !== "ready");
  // Someone who already has one from this template is left out until it is chosen on purpose.
  const [picked, setPicked] = useState<string[]>(() => ready.filter((r) => ready.length === 1 || !r.has_other).map((r) => r.person_id));
  const { busy, problem, go } = useIssuing<IssueResult>(onDone);
  // After a lost answer the choice stays as it was sent; the repeat must be the same request.
  const locked = busy || !!problem?.offline;
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const issue = () => go(() => issueAction(slug, { ...target, personIds: picked, fingerprint: preview.fingerprint, requestKey }));
  const shown = ready[0] ?? preview.rows[0];

  if (!preview.rows.length)
    return (
      <Card className="space-y-4 p-4 sm:p-5">
        <Alert tone="warning" title={t("certificates.issue.nobody")}>
          {t(target.target === "event" ? "certificates.issue.nobodyEvent" : "certificates.issue.nobodyClass")}
        </Alert>
        <button type="button" onClick={back} className={buttonClass("secondary")}>
          {t("common.back")}
        </button>
      </Card>
    );
  return (
    <div className="space-y-5">
      <section aria-labelledby="iss-sheet">
        <h2 id="iss-sheet" className="text-base font-semibold text-ink">
          {t("certificates.preview.title")}
        </h2>
        <p className="mb-3 text-sm text-ink-muted">{t("certificates.preview.numberLater")}</p>
        <PreviewSheet institution={institution} preview={preview} row={shown} sheets={sheets} />
      </section>
      <Card>
        <CardHeader title={t("certificates.issue.list", { n: ready.length })} description={t("certificates.issue.listHint")} />
        <ul className="divide-y divide-line">
          {ready.map((r) => (
            <li key={r.person_id} className="px-4 py-2 sm:px-5">
              <Pick checked={picked.includes(r.person_id)} disabled={locked} onChange={() => toggle(r.person_id)} label={r.name} detail={[r.number, r.detail].filter(Boolean).join(" · ")}>
                {r.has_other && (
                  <span className="mt-0.5 flex items-start gap-1 text-xs text-warn">
                    <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {t("certificates.issue.hasOther")}
                  </span>
                )}
              </Pick>
              {preview.rows.length > 1 && (
                <details className="ml-8">
                  <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm text-brand-700 hover:underline">
                    {t("certificates.issue.wording")}
                    <span className="sr-only">: {r.name}</span>
                  </summary>
                  <p lang={preview.language} className="mb-2 whitespace-pre-line break-words rounded-lg bg-surface p-3 text-sm text-ink">
                    {r.body}
                  </p>
                </details>
              )}
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <div className="border-t border-line px-4 py-4 sm:px-5">
            <h3 className="text-sm font-semibold text-ink">{t("certificates.issue.leftOut", { n: others.length })}</h3>
            <ul className="mt-2 space-y-2 text-sm">
              {others.map((r) => (
                <li key={r.person_id} className="flex items-start gap-2">
                  <CircleSlash aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                  <span className="min-w-0 break-words">
                    {r.name} — {t(`certificates.skip.${r.state}`)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <Problem p={problem} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={issue} disabled={busy || picked.length === 0} className={buttonClass("primary")}>
          {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Award aria-hidden className="h-4 w-4" />}
          {problem?.offline ? t("common.retry") : picked.length === 1 ? t("certificates.issue.issueOne") : t("certificates.issue.issueMany", { n: picked.length })}
        </button>
        <button type="button" onClick={back} disabled={locked} className={buttonClass("secondary")}>
          {t("common.back")}
        </button>
        <p className="w-full text-xs text-ink-muted">{t("certificates.issue.final")}</p>
      </div>
    </div>
  );
}

function Pick({ checked, disabled, onChange, label, detail, children }: { checked: boolean; disabled: boolean; onChange: () => void; label: string; detail: string; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={onChange} className="h-5 w-5 shrink-0 accent-brand-700" />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm text-ink">
        <span className="block break-words font-medium">{label}</span>
        {detail && <span className="block break-words text-xs text-ink-muted">{detail}</span>}
        {children}
      </label>
    </div>
  );
}

function Done({ slug, result, again }: { slug: string; result: IssueResult; again: () => void }) {
  const t = useT();
  const n = result.issued.length;
  return (
    <div className="space-y-5">
      {n > 0 ? (
        <Alert tone="success" title={n === 1 ? t("certificates.done.one") : t("certificates.done.many", { n })}>
          {t("certificates.done.body")}
        </Alert>
      ) : (
        <Alert tone="warning" title={t("certificates.done.none")} />
      )}
      {n > 0 && (
        <Card>
          <CardHeader title={t("certificates.done.issued")} />
          <ul className="divide-y divide-line">
            {result.issued.map((r) => (
              <li key={r.id}>
                <Link href={`/w/${slug}/certificates/${r.id}`} className="flex min-h-11 flex-wrap items-center gap-x-3 px-4 py-2 text-sm hover:bg-surface sm:px-5">
                  <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-ok" />
                  <span className="min-w-0 break-words font-medium text-ink">{r.name}</span>
                  <span className="tabular-nums text-ink-muted">{r.number}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {result.skipped.length > 0 && (
        <Card>
          <CardHeader title={t("certificates.done.skipped")} />
          <ul className="divide-y divide-line">
            {result.skipped.map((r) => (
              <li key={r.person_id} className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm sm:px-5">
                <CircleSlash aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="min-w-0 break-words">
                  {r.name} — {t(`certificates.skip.${r.reason}`)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={again} className={buttonClass("primary")}>
          {t("certificates.done.again")}
        </button>
        <Link href={`/w/${slug}/certificates`} className={buttonClass("secondary")}>
          {t("certificates.done.all")}
        </Link>
      </div>
    </div>
  );
}

// ───────────── Reissue ─────────────

type ReissuePreviewed = { programId: string; preview: IssuePreview; requestKey: string };

export function ReissueForm({ slug, institution, certificateId, programmes, sheets }: { slug: string; institution: string; certificateId: string; programmes: Option[] | null; sheets: Sheets }) {
  const t = useT();
  const router = useRouter();
  const [data, setData] = useState<ReissuePreviewed | null>(null);
  const { busy, problem, go, clear } = useIssuing<{ id: string }>((d) => router.push(`/w/${slug}/certificates/${d.id}`));
  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-5">
        <ActionForm
          action={previewReissueAction}
          refresh={false}
          onSuccess={(d) => {
            clear();
            setData(d as ReissuePreviewed);
          }}
          className="space-y-4"
        >
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="certificateId" value={certificateId} />
          <p className="text-sm text-ink">{t("certificates.reissue.how")}</p>
          {programmes && (
            <SelectField name="programId" label={t("certificates.field.programme")} hint={t("certificates.issue.programmeHint")} required placeholder={t("certificates.issue.choose")} options={programmes} />
          )}
          <SubmitButton variant={data ? "secondary" : "primary"}>{t("certificates.issue.preview")}</SubmitButton>
        </ActionForm>
      </Card>
      {data && (
        <section aria-labelledby="re-sheet" className="space-y-4">
          <div>
            <h2 id="re-sheet" className="text-base font-semibold text-ink">
              {t("certificates.preview.title")}
            </h2>
            <p className="text-sm text-ink-muted">{t("certificates.preview.numberLater")}</p>
          </div>
          <PreviewSheet institution={institution} preview={data.preview} row={data.preview.rows[0]} sheets={sheets} />
          <Problem p={problem} />
          <button
            type="button"
            disabled={busy}
            onClick={() => go(() => reissueAction(slug, { certificateId, programId: data.programId, fingerprint: data.preview.fingerprint, requestKey: data.requestKey }))}
            className={buttonClass("primary")}
          >
            {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Award aria-hidden className="h-4 w-4" />}
            {problem?.offline ? t("common.retry") : t("certificates.reissue.action")}
          </button>
          <p className="text-xs text-ink-muted">{t("certificates.issue.final")}</p>
        </section>
      )}
    </div>
  );
}
