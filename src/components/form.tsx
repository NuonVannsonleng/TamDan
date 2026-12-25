"use client";
// Form kit: submits to a server action, shows field errors next to inputs, keeps the button busy
// while saving, and on connection loss says plainly that nothing was confirmed and offers Retry.
import { createContext, useContext, useId, useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, WifiOff } from "lucide-react";
import type { ActionResult } from "@/server/errors";
import { Alert, buttonClass, cx, type ButtonVariant } from "./ui";
import { useT } from "./i18n";
import { useWriteLocked } from "./plan-lock";
import { Sheet } from "./sheet";
import { useToast } from "./toast";

type AnyAction = (fd: FormData) => Promise<ActionResult<unknown>>;

const FormCtx = createContext<{ fields: Record<string, string>; pending: boolean; locked: boolean }>({ fields: {}, pending: false, locked: false });

export function ActionForm({
  action,
  children,
  className,
  onSuccess,
  successMessage,
  redirectTo,
  resetOnSuccess,
  confirm,
  refresh = true,
  always = false,
}: {
  action: AnyAction;
  children: ReactNode;
  className?: string;
  onSuccess?: (data: unknown) => void;
  successMessage?: string;
  redirectTo?: string | ((data: unknown) => string | undefined);
  resetOnSuccess?: boolean;
  confirm?: string;
  refresh?: boolean;
  /** Works even when the TamDan plan makes this page view-only: ending access, opting out, plans. */
  always?: boolean;
}) {
  const t = useT();
  const locked = useWriteLocked() && !always;
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const lastFd = useRef<FormData | null>(null);

  const submit = (fd: FormData) => {
    lastFd.current = fd;
    setError(null);
    setOffline(false);
    start(async () => {
      let res: ActionResult<unknown>;
      try {
        res = await action(fd);
      } catch {
        // The request failed or the response was lost: we do not know whether it was saved.
        setOffline(true);
        return;
      }
      if (!res.ok) {
        setFields(res.error.fields ?? {});
        setError(res.error.message);
        return;
      }
      setFields({});
      if (resetOnSuccess) formRef.current?.reset();
      const dest = typeof redirectTo === "function" ? redirectTo(res.data) : redirectTo;
      // Nobody should wonder whether a button worked: without its own answer, a form says "Done".
      if (successMessage) toast(successMessage);
      else if (!dest && !onSuccess) toast(t("common.done"));
      onSuccess?.(res.data);
      if (dest) router.push(dest);
      else if (refresh) router.refresh();
    });
  };

  return (
    <FormCtx.Provider value={{ fields, pending, locked }}>
      <form
        ref={formRef}
        noValidate
        className={className}
        aria-busy={pending}
        onSubmit={(e) => {
          e.preventDefault();
          if (locked) return;
          if (confirm && !confirming) {
            setConfirming(true);
            return;
          }
          setConfirming(false);
          submit(new FormData(e.currentTarget));
        }}
      >
        {error && (
          <Alert tone="error" className="mb-4">
            {error}
          </Alert>
        )}
        {offline && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
            <WifiOff aria-hidden className="h-4 w-4" />
            <span className="flex-1">{t("common.connectionLost")}</span>
            <button type="button" className={buttonClass("secondary", "sm")} onClick={() => lastFd.current && submit(lastFd.current)}>
              {t("common.retry")}
            </button>
          </div>
        )}
        {children}
        {confirm && (
          <Sheet open={confirming} onClose={() => setConfirming(false)} label={confirm} role="alertdialog">
            <p className="mb-5 text-pretty text-lg font-semibold leading-snug text-heading">{confirm}</p>
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <button type="submit" className={buttonClass("danger", "md", "sm:min-w-28")}>
                {t("common.confirm")}
              </button>
              <button type="button" className={buttonClass("secondary", "md", "sm:min-w-28")} onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </button>
            </div>
          </Sheet>
        )}
      </form>
    </FormCtx.Provider>
  );
}

export function useFormState() {
  return useContext(FormCtx);
}

export function SubmitButton({
  children,
  variant = "primary",
  className,
  size = "md",
  name,
  value,
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  className?: string;
  size?: "sm" | "md" | "lg";
  name?: string;
  value?: string;
}) {
  const t = useT();
  const { pending, locked } = useFormState();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || locked}
      title={locked ? t("plan.locked") : undefined}
      aria-describedby={locked ? "plan-banner" : undefined}
      className={buttonClass(variant, size, className)}
    >
      {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

function FieldShell({
  id,
  label,
  hint,
  error,
  required,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const t = useT();
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
        {required ? (
          <span className="text-danger" aria-hidden>
            {" "}
            *
          </span>
        ) : (
          <span className="ml-1 text-xs font-normal text-ink-muted">({t("common.optional")})</span>
        )}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 animate-reveal text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export const inputClass =
  "block w-full rounded-xl border border-line bg-card px-3 py-2 text-base sm:text-sm text-ink placeholder:text-ink-muted/70 min-h-11 aria-[invalid=true]:border-danger";

export function TextField({
  name,
  label,
  hint,
  required,
  className,
  ...p
}: Omit<ComponentProps<"input">, "name"> & { name: string; label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  const { fields } = useFormState();
  const error = fields[name];
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required} className={className}>
      <input
        id={id}
        name={name}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={inputClass}
        {...p}
      />
    </FieldShell>
  );
}

export function TextareaField({
  name,
  label,
  hint,
  required,
  className,
  ...p
}: Omit<ComponentProps<"textarea">, "name"> & { name: string; label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  const { fields } = useFormState();
  const error = fields[name];
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required} className={className}>
      <textarea
        id={id}
        name={name}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cx(inputClass, "min-h-24")}
        {...p}
      />
    </FieldShell>
  );
}

export function SelectField({
  name,
  label,
  hint,
  required,
  options,
  className,
  placeholder,
  ...p
}: Omit<ComponentProps<"select">, "name"> & {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  const id = useId();
  const { fields } = useFormState();
  const error = fields[name];
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required} className={className}>
      <select
        id={id}
        name={name}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={inputClass}
        {...p}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export function CheckboxField({ name, label, hint, ...p }: Omit<ComponentProps<"input">, "name" | "type"> & { name: string; label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" name={name} className="mt-1 h-5 w-5 accent-brand-700" aria-describedby={hint ? `${id}-hint` : undefined} {...p} />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-ink-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** A single-button form that calls an action (e.g. Revoke, Resend). */
export function ActionButton({
  action,
  children,
  variant = "secondary",
  size = "sm",
  confirm,
  hidden,
  successMessage,
  redirectTo,
  onSuccess,
  always,
}: {
  action: AnyAction;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  confirm?: string;
  hidden?: Record<string, string>;
  successMessage?: string;
  redirectTo?: string;
  onSuccess?: () => void;
  always?: boolean;
}) {
  return (
    <ActionForm action={action} always={always} confirm={confirm} className="inline-block" successMessage={successMessage} redirectTo={redirectTo} onSuccess={onSuccess}>
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <SubmitButton variant={variant} size={size}>
        {children}
      </SubmitButton>
    </ActionForm>
  );
}
