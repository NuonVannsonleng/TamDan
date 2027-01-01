"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";
import { Alert, Button } from "@/components/ui";
import { tryBakongAction } from "../actions";

export function TryBakong() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const ask = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const r = await tryBakongAction();
      setSaid(r.ok ? { ok: r.data.result === "ok", text: t(`platform.pay.result.${r.data.result}`) } : { ok: false, text: r.error.message });
    } catch {
      setSaid({ ok: false, text: t("error.unexpected") });
    }
    setBusy(false);
  };
  return (
    <>
      <p className="text-sm text-ink-muted">{t("platform.pay.tryHint")}</p>
      <Button variant="secondary" onClick={ask} disabled={busy}>
        {t(busy ? "platform.pay.trying" : "platform.pay.try")}
      </Button>
      <div role="status">{said && <Alert tone={said.ok ? "success" : "error"}>{said.text}</Alert>}</div>
    </>
  );
}
