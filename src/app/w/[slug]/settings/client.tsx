"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, CheckboxField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert, buttonClass } from "@/components/ui";
import { inviteAction, grantRoleAction, transferOwnershipAction } from "./actions";

export function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={buttonClass("secondary", "sm")}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      {done ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
      {done ? t("common.copied") : t("invitations.copyLink")}
    </button>
  );
}

export function InviteForm({
  slug,
  roles,
  campuses,
  defaultRole,
  personId,
  defaultEmail,
}: {
  slug: string;
  roles: string[];
  campuses: { id: string; name: string }[];
  defaultRole?: string;
  personId?: string;
  defaultEmail?: string;
}) {
  const t = useT();
  const [result, setResult] = useState<{ link: string; email: string } | null>(null);
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [role, setRole] = useState(defaultRole ?? roles[0]);
  const [campus, setCampus] = useState("");
  const campusName = campus ? campuses.find((c) => c.id === campus)?.name : t("common.wholeInstitution");
  return (
    <div className="space-y-4">
      <ActionForm
        action={inviteAction}
        onSuccess={(d) => {
          setResult({ link: (d as { link: string }).link, email });
          setEmail("");
        }}
        successMessage={t("invitations.sent")}
        className="space-y-4"
      >
        <input type="hidden" name="slug" value={slug} />
        {personId && <input type="hidden" name="personId" value={personId} />}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField name="email" type="email" label={t("invitations.email")} required value={email} onChange={(e) => setEmail(e.target.value)} />
          <SelectField
            name="role"
            label={t("invitations.role")}
            required
            value={role}
            onChange={(e) => setRole(e.target.value)}
            options={roles.map((r) => ({ value: r, label: t(`role.${r}`) }))}
          />
          <SelectField
            name="campusId"
            label={t("invitations.campus")}
            value={campus}
            onChange={(e) => setCampus(e.target.value)}
            options={[{ value: "", label: t("common.wholeInstitution") }, ...campuses.map((c) => ({ value: c.id, label: c.name }))]}
          />
        </div>
        <p className="text-sm text-ink-muted" aria-live="polite">
          {t("members.grantScope", { role: t(`role.${role}`), scope: campusName ?? "" })} {t(`roleDesc.${role}`)}
        </p>
        <SubmitButton>{t("invitations.send")}</SubmitButton>
      </ActionForm>
      {result && (
        <Alert tone="info">
          <p>{t("invitations.linkCreated", { email: result.email })}</p>
          <p className="my-2 break-all font-mono text-xs">{result.link}</p>
          <CopyButton text={result.link} />
        </Alert>
      )}
    </div>
  );
}

export function GrantRoleForm({ slug, membershipId, roles, campuses }: { slug: string; membershipId: string; roles: string[]; campuses: { id: string; name: string }[] }) {
  const t = useT();
  const [role, setRole] = useState("") /* nobody becomes an owner by leaving the first choice as it is */;
  const [campus, setCampus] = useState("");
  const scope = campus ? campuses.find((c) => c.id === campus)?.name : t("common.wholeInstitution");
  return (
    <ActionForm action={grantRoleAction} confirm={role === "owner" ? t("members.grantOwnerConfirm") : undefined} successMessage={t("members.granted")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField name="role" label={t("members.role")} required placeholder={t("members.chooseRole")} value={role} onChange={(e) => setRole(e.target.value)} options={roles.map((r) => ({ value: r, label: t(`role.${r}`) }))} />
        <SelectField
          name="campusId"
          label={t("members.scope")}
          value={campus}
          onChange={(e) => setCampus(e.target.value)}
          options={[{ value: "", label: t("common.wholeInstitution") }, ...campuses.map((c) => ({ value: c.id, label: c.name }))]}
        />
      </div>
      {/* Show the scope of the grant before saving. */}
      <p className="rounded-md bg-surface-2 px-3 py-2 text-sm" aria-live="polite">
        {role ? t("members.grantScope", { role: t(`role.${role}`), scope: scope ?? "" }) : t("members.chooseRoleFirst")}
      </p>
      <SubmitButton size="sm">{t("members.grant")}</SubmitButton>
    </ActionForm>
  );
}

export function TransferOwnershipForm({ slug, members }: { slug: string; members: { id: string; name: string }[] }) {
  const t = useT();
  return (
    <ActionForm action={transferOwnershipAction} successMessage={t("members.transferDone")} confirm={t("members.transfer") + "?"} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <SelectField name="successor" label={t("members.successor")} required placeholder="—" options={members.map((m) => ({ value: m.id, label: m.name }))} />
      <CheckboxField name="keepMine" label={t("members.keepMine")} defaultChecked />
      <SubmitButton variant="secondary">{t("members.transfer")}</SubmitButton>
    </ActionForm>
  );
}

export { TextField };
