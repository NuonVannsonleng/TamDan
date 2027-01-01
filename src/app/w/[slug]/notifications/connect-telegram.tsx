"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { useT } from "@/components/i18n";
import { Alert, Button, buttonClass } from "@/components/ui";
import { qrPath } from "@/lib/qr";
import { startTelegramAction } from "./actions";

const BORDER = 4; // light modules a scanner needs around the code

/** Makes the person's own link, then looks every few seconds whether Telegram has confirmed it. */
export function ConnectTelegram({ slug }: { slug: string }) {
  const t = useT();
  const router = useRouter();
  const [link, setLink] = useState<{ url: string; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!link) return;
    const i = setInterval(() => {
      if (Date.now() > link.until) setLink(null);
      else if (document.visibilityState === "visible") router.refresh();
    }, 4_000);
    return () => clearInterval(i);
  }, [link, router]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await startTelegramAction(slug);
      if (r.ok) setLink(r.data);
      else setError(r.error.message);
    } catch {
      setError(t("error.unexpected"));
    }
    setBusy(false);
  };

  if (!link)
    return (
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <Button onClick={start} disabled={busy}>
          <Send aria-hidden className="h-4 w-4" />
          {t("messaging.telegram.connect")}
        </Button>
      </div>
    );
  const qr = qrPath(link.url);
  const box = qr.size + BORDER * 2;
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-ink">
        <li>{t("messaging.telegram.step1")}</li>
        <li>{t("messaging.telegram.step2")}</li>
        <li>{t("messaging.telegram.step3")}</li>
      </ol>
      <a href={link.url} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>
        <Send aria-hidden className="h-4 w-4" />
        {t("messaging.telegram.open")}
      </a>
      <div className="hidden items-center gap-4 sm:flex">
        <svg viewBox={`0 0 ${box} ${box}`} role="img" aria-label={t("messaging.telegram.qr")} className="h-40 w-40 shrink-0 rounded-lg border border-line bg-white" shapeRendering="crispEdges">
          <path transform={`translate(${BORDER} ${BORDER})`} d={qr.d} fill="#000" />
        </svg>
        <p className="text-ink-muted">{t("messaging.telegram.qrHint")}</p>
      </div>
      <p role="status" className="text-ink-muted">
        {t("messaging.telegram.waiting")}
      </p>
    </div>
  );
}
