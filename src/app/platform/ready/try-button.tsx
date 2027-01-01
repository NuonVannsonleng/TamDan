"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";
import { Alert, Button } from "@/components/ui";
import type { ActionResult } from "@/server/errors";

/** Tries a connection and says how it went. `texts` holds tryHint, try, trying and result.*. */
export function TryButton({ texts, good, action }: { texts: string; good: string; action: () => Promise<ActionResult<{ result: string }>> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const ask = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const r = await action();
      setSaid(r.ok ? { ok: r.data.result === good, text: t(`${texts}.result.${r.data.result}`) } : { ok: false, text: r.error.message });
    } catch {
      setSaid({ ok: false, text: t("error.unexpected") });
    }
    setBusy(false);
  };
  return (
    <>
      <p className="text-sm text-ink-muted">{t(`${texts}.tryHint`)}</p>
      <Button variant="secondary" onClick={ask} disabled={busy}>
        {t(busy ? `${texts}.trying` : `${texts}.try`)}
      </Button>
      <div role="status">{said && <Alert tone={said.ok ? "success" : "error"}>{said.text}</Alert>}</div>
    </>
  );
}
