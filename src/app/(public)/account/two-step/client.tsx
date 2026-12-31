"use client";
// Turning two-step sign-in on (password, scan, code, recovery codes) and, once on, new codes or off.
// The key and the recovery codes live only in this page's memory; a reload starts again.
import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { useToast } from "@/components/toast";
import { Button, Card, LinkButton } from "@/components/ui";
import { confirmTwoStepAction, newRecoveryCodesAction, startTwoStepAction, turnOffTwoStepAction } from "../../actions";

interface Started {
  secret: string;
  uri: string;
  qr: { d: string; size: number };
}
const BORDER = 4;

const codeProps = { required: true, inputMode: "numeric", autoComplete: "one-time-code", maxLength: 7 } as const;

export function SetUpTwoStep({ next }: { next: string }) {
  const t = useT();
  const [started, setStarted] = useState<Started | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <RecoveryCodes codes={codes} next={next} />;
  if (!started)
    return (
      <Card className="p-5">
        <h2 className="mb-3 font-semibold text-heading">{t("twoStep.setup.passwordTitle")}</h2>
        <ActionForm key="password" action={startTwoStepAction} onSuccess={(d) => setStarted(d as Started)} refresh={false} className="space-y-4">
          <TextField name="password" type="password" autoComplete="current-password" label={t("auth.password")} required />
          <SubmitButton>{t("twoStep.setup.next")}</SubmitButton>
        </ActionForm>
      </Card>
    );
  const box = started.qr.size + BORDER * 2;
  return (
    <Card className="animate-reveal space-y-5 p-5">
      <div>
        <h2 className="font-semibold text-heading">{t("twoStep.setup.scanTitle")}</h2>
        <p className="mt-1 text-sm text-ink-muted">{t("twoStep.setup.scanBody")}</p>
        <svg role="img" aria-label={t("twoStep.setup.qrLabel")} viewBox={`${-BORDER} ${-BORDER} ${box} ${box}`} shapeRendering="crispEdges" className="mx-auto my-4 w-full max-w-60 rounded-lg bg-white">
          <path d={started.qr.d} fill="#000" />
        </svg>
        <p className="text-center text-sm sm:hidden">
          <a href={started.uri} className="inline-flex min-h-11 items-center text-brand-700 underline">
            {t("twoStep.setup.samePhone")}
          </a>
        </p>
        <p className="text-sm text-ink-muted">{t("twoStep.setup.key")}</p>
        <p className="mt-1 select-all break-all rounded-lg bg-surface-2 px-3 py-2 font-mono text-sm">{started.secret.replace(/(.{4})(?=.)/g, "$1 ")}</p>
      </div>
      <div className="border-t border-line pt-5">
        <h2 className="mb-3 font-semibold text-heading">{t("twoStep.setup.codeTitle")}</h2>
        <ActionForm key="code" action={confirmTwoStepAction} onSuccess={(d) => setCodes(d as string[])} refresh={false} className="space-y-4">
          <TextField name="code" label={t("twoStep.code.label")} hint={t("twoStep.setup.others")} {...codeProps} />
          <SubmitButton>{t("twoStep.setup.confirm")}</SubmitButton>
        </ActionForm>
      </div>
    </Card>
  );
}

function RecoveryCodes({ codes, next }: { codes: string[]; next: string }) {
  const t = useT();
  const toast = useToast();
  const save = () => {
    const url = URL.createObjectURL(new Blob([[t("twoStep.codes.fileIntro"), "", ...codes, ""].join("\r\n")], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "tamdan-recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Card className="animate-reveal p-5">
      <h2 className="font-semibold text-heading">{t("twoStep.codes.title")}</h2>
      <p className="mt-1 text-sm text-ink-muted">{t("twoStep.codes.body")}</p>
      <ul className="my-4 grid gap-x-6 gap-y-2 rounded-lg bg-surface-2 p-4 font-mono sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => toast(t("twoStep.codes.copied")), () => {})}>
          <Copy aria-hidden className="h-4 w-4" />
          {t("twoStep.codes.copy")}
        </Button>
        <Button variant="secondary" onClick={save}>
          <Download aria-hidden className="h-4 w-4" />
          {t("twoStep.codes.download")}
        </Button>
        <LinkButton href={next}>{t("twoStep.codes.done")}</LinkButton>
      </div>
    </Card>
  );
}

export function ManageTwoStep({ codesLeft }: { codesLeft: number }) {
  const t = useT();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <RecoveryCodes codes={codes} next="/account" />;
  return (
    <>
      <Card className="p-5">
        <h2 className="font-semibold text-heading">{t("twoStep.again.title")}</h2>
        <p className="mb-4 mt-1 text-sm text-ink-muted">{t("twoStep.again.body", { count: codesLeft })}</p>
        <ActionForm action={newRecoveryCodesAction} onSuccess={(d) => setCodes(d as string[])} refresh={false} className="space-y-4">
          <TextField name="code" label={t("twoStep.code.either")} required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={30} />
          <SubmitButton variant="secondary">{t("twoStep.again.submit")}</SubmitButton>
        </ActionForm>
      </Card>
      <Card className="p-5">
        <h2 className="font-semibold text-heading">{t("twoStep.offForm.title")}</h2>
        <p className="mb-4 mt-1 text-sm text-ink-muted">{t("twoStep.offForm.body")}</p>
        <ActionForm action={turnOffTwoStepAction} successMessage={t("twoStep.offForm.done")} redirectTo="/account" className="space-y-4">
          <TextField name="password" type="password" autoComplete="current-password" label={t("auth.password")} required />
          <TextField name="code" label={t("twoStep.code.either")} required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={30} />
          <SubmitButton variant="danger">{t("twoStep.offForm.submit")}</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
