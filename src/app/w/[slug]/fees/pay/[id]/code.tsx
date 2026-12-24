"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2, WifiOff } from "lucide-react";
import { ActionButton } from "@/components/form";
import { useT } from "@/components/i18n";
import { Button, Card, cx } from "@/components/ui";
import { checkPaymentAction, pretendToPayAction } from "../actions";

/** Asks every few seconds while the page is open and visible, and shows the result when it changes. */
export function Watch({ slug, id, until, state }: { slug: string; id: string; until: number; state: "waiting" | "late" }) {
  const t = useT();
  const router = useRouter();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      if (document.visibilityState === "visible") {
        try {
          const r = await checkPaymentAction(slug, id);
          if (!live) return;
          setOffline(false);
          if (r.ok && r.data !== state) return router.refresh();
        } catch {
          if (live) setOffline(true);
        }
      }
      if (live) timer = setTimeout(ask, state === "waiting" ? 4_000 : 20_000);
    };
    timer = setTimeout(ask, 2_500);
    // Back from the bank app: ask at once.
    const back = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      void ask();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [slug, id, state, until, router]);
  return offline ? (
    <p role="status" className="mb-4 flex items-center gap-2 rounded-lg bg-warn-50 px-4 py-3 text-sm text-warn">
      <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
      {t("khqr.offline")}
    </p>
  ) : null;
}

const LASTS = 600; // seconds a code can be used
const BORDER = 4; // light modules a scanner needs around the code

export function CodeCard({ slug, id, test, qr, receiver, amount, invoice, until }: { slug: string; id: string; test: boolean; qr: { d: string; size: number }; receiver: string; amount: string; invoice: string; until: number }) {
  const t = useT();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.round((until - Date.now()) / 1000)));
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }, [until]);
  const box = qr.size + BORDER * 2;

  const save = () => {
    const c = document.createElement("canvas");
    const cell = 14;
    const width = box * cell;
    c.width = width;
    c.height = width + 170;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#122746";
    g.textAlign = "center";
    g.font = "600 38px sans-serif";
    g.fillText(receiver, width / 2, 62, width - 60);
    g.font = "700 54px sans-serif";
    g.fillText(amount, width / 2, 130, width - 60);
    g.translate(BORDER * cell, 150 + 3 * cell); // keep the quiet zone clear of the text above
    g.scale(cell, cell);
    g.fillStyle = "#000";
    g.fill(new Path2D(qr.d));
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = `KHQR-${invoice}.png`;
    a.click();
  };

  return (
    <Card className="overflow-hidden text-center">
      <div className="bg-navy-900 px-4 py-4 text-white">
        <p className="break-words font-medium">{receiver}</p>
        <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums">{amount}</p>
        <p className="mt-1 text-sm text-white/80">{invoice}</p>
      </div>
      {/* The time that is left; the same is written below the code. */}
      <div aria-hidden className="h-1.5 bg-surface-2">
        <div className={cx("h-full transition-[width] duration-1000 ease-linear", left !== null && left < 60 ? "bg-danger-solid" : "bg-cyan")} style={{ width: `${left === null ? 100 : Math.min(100, (left / LASTS) * 100)}%` }} />
      </div>
      <div className="px-4 pb-5 pt-4 sm:px-6">
        <svg role="img" aria-label={t("khqr.code.label", { amount, receiver })} viewBox={`${-BORDER} ${-BORDER} ${box} ${box}`} shapeRendering="crispEdges" className="mx-auto mb-2 w-full max-w-72 rounded-lg bg-white">
          <path d={qr.d} fill="#000" />
        </svg>
        <p className="flex items-center justify-center gap-2 text-sm text-ink-muted">
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          <span role="status">{t("khqr.code.waiting")}</span>
        </p>
        {left !== null && (
          <p className={left < 60 ? "mt-1 text-sm font-medium text-danger" : "mt-1 text-sm"}>{t("khqr.code.left", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</p>
        )}
        <ol className="mx-auto mt-4 max-w-sm list-decimal space-y-1 pl-5 text-left text-sm">
          <li>{t("khqr.code.step1")}</li>
          <li>{t("khqr.code.step2")}</li>
          <li>{t("khqr.code.step3")}</li>
        </ol>
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="secondary" onClick={save}>
            <Download aria-hidden className="h-4 w-4" />
            {t("khqr.code.save")}
          </Button>
          {test && (
            <ActionButton action={pretendToPayAction} hidden={{ slug, id }} variant="accent" size="md">
              {t("khqr.code.pretend")}
            </ActionButton>
          )}
        </div>
      </div>
    </Card>
  );
}
