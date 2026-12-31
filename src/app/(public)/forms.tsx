"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ActionForm, SubmitButton, TextField, SelectField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert, buttonClass } from "@/components/ui";
import {
  signInAction,
  signUpAction,
  forgotAction,
  resetAction,
  acceptInviteAction,
  createInstitutionAction,
  resendVerificationAction,
} from "./actions";
import { INSTITUTION_TYPES } from "@/lib/templates";
import { clearingOtherAccounts } from "@/components/offline/sign-in";

export type DemoPerson = { email: string; name: string; roles: string[]; institution: string };

export function SignInForm({ next, email: initial, people }: { next?: string; email?: string; people?: DemoPerson[] }) {
  const t = useT();
  const [email, setEmail] = useState(initial);
  return (
    <ActionForm action={clearingOtherAccounts(signInAction)} redirectTo={(d) => (d as { next: string }).next} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      {people && (
        <SelectField
          name="demoPerson"
          label={t("demoSite.person")}
          hint={t("demoSite.personHint")}
          placeholder={t("demoSite.choose")}
          options={people.map((p) => ({ value: p.email, label: `${p.roles.map((r) => t(`role.${r}`)).join(", ")}: ${p.name}, ${p.institution}` }))}
          onChange={(e) => setEmail(e.target.value)}
        />
      )}
      <TextField key={email} name="email" type="email" autoComplete="email" label={t("auth.email")} required defaultValue={email} />
      <TextField name="password" type="password" autoComplete="current-password" label={t("auth.password")} required />
      <SubmitButton className="w-full">{t("auth.signin")}</SubmitButton>
    </ActionForm>
  );
}

export function SignUpForm({ next, email }: { next?: string; email?: string }) {
  const t = useT();
  return (
    <ActionForm
      action={clearingOtherAccounts(signUpAction)}
      redirectTo={(d) => {
        const r = d as { next: string; created: boolean };
        return r.created ? `/verify-pending?next=${encodeURIComponent(r.next)}` : "/verify-pending?sent=1";
      }}
      className="space-y-4"
    >
      <input type="hidden" name="next" value={next ?? ""} />
      <TextField name="displayName" autoComplete="name" label={t("auth.displayName")} required />
      <TextField name="email" type="email" autoComplete="email" label={t("auth.email")} required defaultValue={email} />
      <TextField name="password" type="password" autoComplete="new-password" label={t("auth.password")} hint={t("auth.passwordHint")} required minLength={10} />
      <SubmitButton className="w-full">{t("auth.signup")}</SubmitButton>
    </ActionForm>
  );
}

export function ForgotForm() {
  const t = useT();
  const [sent, setSent] = useState(false);
  // Stays on the page: a short pop-up is easy to miss when the next step is in another app.
  return (
    <ActionForm action={forgotAction} onSuccess={() => setSent(true)} className="space-y-4" refresh={false}>
      {sent && (
        <Alert tone="success" role="status">
          {t("auth.resetSent")}
        </Alert>
      )}
      <TextField name="email" type="email" autoComplete="email" label={t("auth.email")} required />
      <SubmitButton className="w-full">{t("auth.sendReset")}</SubmitButton>
    </ActionForm>
  );
}

export function ResetForm({ token }: { token: string }) {
  const t = useT();
  return (
    <ActionForm action={resetAction} redirectTo="/signin?reset=1" className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <TextField name="password" type="password" autoComplete="new-password" label={t("auth.newPassword")} hint={t("auth.passwordHint")} required />
      <SubmitButton className="w-full">{t("common.save")}</SubmitButton>
    </ActionForm>
  );
}

export function ResendVerification() {
  const t = useT();
  return (
    <ActionForm action={resendVerificationAction} successMessage={t("auth.verifyResent")} refresh={false}>
      <SubmitButton variant="secondary">{t("auth.verifyResend")}</SubmitButton>
    </ActionForm>
  );
}

export function AcceptInviteForm({ token }: { token: string }) {
  const t = useT();
  return (
    <ActionForm action={acceptInviteAction} redirectTo={(d) => `/w/${(d as { slug: string }).slug}`}>
      <input type="hidden" name="token" value={token} />
      <SubmitButton className="w-full" size="lg">
        {t("invite.accept")}
      </SubmitButton>
    </ActionForm>
  );
}

export function PasteInviteForm() {
  const t = useT();
  const router = useRouter();
  const [v, setV] = useState("");
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        const token = v.trim().split("/invite/").pop()?.split(/[?#]/)[0];
        if (token) router.push(`/invite/${token}`);
      }}
    >
      <label className="sr-only" htmlFor="invite-link">
        {t("landing.pasteLink")}
      </label>
      <input
        id="invite-link"
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder={t("landing.pasteLink")}
        className="min-h-11 flex-1 rounded-lg border border-field bg-card px-3 text-sm text-ink placeholder:text-ink-muted"
      />
      <button type="submit" className={buttonClass("secondary")}>
        {t("landing.openInvite")}
      </button>
    </form>
  );
}

const TIMEZONES = ["Asia/Phnom_Penh", "Asia/Bangkok", "Asia/Ho_Chi_Minh", "Asia/Singapore", "Asia/Kolkata", "Asia/Tokyo", "Europe/London", "Europe/Paris", "Africa/Nairobi", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"];

function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function CreateInstitutionForm({ defaultLanguage }: { defaultLanguage: string }) {
  const t = useT();
  // One key per page load: a double submit or a retry after a lost response returns the same institution.
  const creationKey = useMemo(() => crypto.randomUUID(), []);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const suggested = slugTouched ? slug : slugify(name);
  return (
    <ActionForm action={createInstitutionAction} redirectTo={(d) => `/w/${(d as { slug: string }).slug}/setup?step=2`} className="space-y-4">
      <input type="hidden" name="creationKey" value={creationKey} />
      <TextField name="name" label={t("create.name")} required value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" />
      <SelectField name="type" label={t("create.type")} required options={INSTITUTION_TYPES.map((x) => ({ value: x, label: t(`type.${x}`) }))} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="country" label={t("create.country")} required defaultValue="Cambodia" autoComplete="country-name" />
        <SelectField
          name="language"
          label={t("create.language")}
          required
          defaultValue={defaultLanguage}
          options={[
            { value: "en", label: "English" },
            { value: "km", label: "ខ្មែរ (Khmer)" },
          ]}
        />
        <SelectField name="timezone" label={t("create.timezone")} required defaultValue="Asia/Phnom_Penh" options={TIMEZONES.map((z) => ({ value: z, label: z }))} />
        <TextField name="currency" label={t("create.currency")} required defaultValue="USD" maxLength={3} />
      </div>
      <TextField
        name="slug"
        label={t("create.slug")}
        hint={`${t("create.slugHint")} /w/${suggested || "your-school"}`}
        required
        value={suggested}
        onChange={(e) => {
          setSlugTouched(true);
          setSlug(e.target.value.toLowerCase());
        }}
        autoCapitalize="none"
        spellCheck={false}
      />
      <p className="text-sm text-ink-muted">{t("create.logoLater")}</p>
      <SubmitButton className="w-full" size="lg">
        {t("create.submit")}
      </SubmitButton>
    </ActionForm>
  );
}

export function DevInboxHint() {
  const t = useT();
  return (
    <p className="text-sm text-ink-muted">
      {t("auth.devInboxHint")}{" "}
      <Link className="text-brand-700 underline" href="/dev/inbox">
        {t("auth.openDevInbox")}
      </Link>
    </p>
  );
}
