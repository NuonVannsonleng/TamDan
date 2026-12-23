"use client";
// The online half of offline attendance: prepare today's registers on this device, see what it
// holds, and send marks. Finished registers are sent by themselves when this card opens or the
// connection returns; every result stays on the screen until the page is left.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DownloadCloud, GitCompareArrows, Loader2, Send, WifiOff } from "lucide-react";
import { Alert, Button, Card, CardHeader, buttonClass } from "@/components/ui";
import { useLocale, useT } from "@/components/i18n";
import { useWriteLocked } from "@/components/plan-lock";
import { fmtMoment, noticeText, RemoveButton, SessionSummary } from "@/components/offline/session";
import { prepareOfflineAction, sendOfflineAction } from "@/app/offline/actions";
import { deviceLock, deviceVault, keepOfflinePage, offlineSupported, onDeviceChange } from "@/lib/offline/browser";
import { sendWaiting, type SendReport } from "@/lib/offline/send";
import type { ConflictRow, OfflineMark, SendInput } from "@/lib/offline/types";
import { VaultError, type LoadResult } from "@/lib/offline/vault";

type Busy = "page" | "list" | "send" | null;
type Message = { tone: "info" | "success" | "error"; text: string };

const transport = async (slug: string, input: SendInput) => {
  const r = await sendOfflineAction(slug, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.data;
};

export function OfflineCard({ slug, userId, institutionId, timezone, enabled, teaches }: { slug: string; userId: string; institutionId: string; timezone: string; enabled: boolean; teaches: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const locked = useWriteLocked();
  const [device, setDevice] = useState<LoadResult | null>(null);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [reports, setReports] = useState<SendReport[]>([]);

  const load = useCallback(async () => {
    let next: LoadResult = { kind: "empty" };
    try {
      next = (await (await deviceVault(false))?.load({ userId, institutionId })) ?? next;
    } catch {
      /* storage unavailable: nothing to show */
    }
    // What was deleted is told once by the vault and stays visible here.
    setDevice((was) => (next.kind === "empty" && was && (was.kind === "otherUser" || was.kind === "unreadable") ? was : next));
  }, [userId, institutionId]);

  const send = async (opts: { finishedOnly?: boolean; sessionId?: string; asDraft?: boolean } = {}) => {
    const vault = await deviceVault(false).catch(() => null);
    if (!vault) return;
    setBusy("send");
    try {
      const done = await sendWaiting({ vault, viewer: { userId, institutionId }, transport, lock: deviceLock, ...opts });
      if (done.length) {
        setMessage(null);
        // Newer answers replace older ones about the same register; the others stay readable.
        setReports((old) => [...done, ...old.filter((o) => !done.some((d) => d.sessionId === o.sessionId))]);
        if (done.some((d) => d.res.result === "sent")) router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: t("offline.card.storageFailed") });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const latest = useRef(send);
  latest.current = send;
  useEffect(() => {
    setSupported(offlineSupported());
    const auto = () => void latest.current({ finishedOnly: true });
    void load().then(() => navigator.onLine && auto());
    window.addEventListener("online", auto);
    const stop = onDeviceChange(() => void load(), false);
    return () => {
      window.removeEventListener("online", auto);
      stop();
    };
  }, [load]);

  const prepare = async () => {
    setMessage(null);
    setReports([]);
    // The page first: names are not stored on a device that couldn't show them offline.
    setBusy("page");
    try {
      if (!(await keepOfflinePage())) return setMessage({ tone: "error", text: t("offline.card.pageFailed") });
      setBusy("list");
      const r = await prepareOfflineAction(slug);
      if (!r.ok) return setMessage({ tone: "error", text: r.error.message });
      const pack = r.data;
      const nothing: Message = { tone: "info", text: t("offline.card.nothing") };
      if (!pack.sessions.length && !(await deviceVault(false))) return setMessage(nothing);
      const vault = await deviceVault(true);
      if (!vault) return setMessage({ tone: "error", text: t("offline.card.unsupported") });
      await vault.save(pack);
      // Asks the browser not to clear this under storage pressure; it may say no.
      void navigator.storage?.persist?.().catch(() => false);
      // The offline page can only learn the language from this cookie.
      if (!/(?:^|; )td_locale=/.test(document.cookie)) document.cookie = `td_locale=${locale}; path=/; max-age=31536000; samesite=lax`;
      setMessage(pack.sessions.length ? { tone: "success", text: t("offline.card.done") } : nothing);
    } catch (e) {
      // Another institution's unsent registers: the reloaded card explains it.
      if (!(e instanceof VaultError)) setMessage({ tone: "error", text: navigator.onLine ? t("offline.card.storageFailed") : t("common.connectionLost") });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const remove = async (sessionId: string) => {
    await (await deviceVault(false))?.remove(sessionId);
    setReports((r) => r.filter((x) => x.sessionId !== sessionId));
    await load();
  };
  const removeAll = async () => {
    await (await deviceVault(false))?.wipe();
    setReports([]);
    setMessage(null);
    await load();
  };
  const dismiss = async () => {
    await (await deviceVault(false))?.dismissNotices();
    await load();
  };

  if (!device) return null; // storage is still being read
  const pack = device.kind === "ready" ? device.pack : null;
  // With the module off, or without classes, only what is still on the device matters.
  if (!(enabled && teaches) && !pack && !reports.length) return null;
  const progress = busy && { page: "offline.card.preparingPage", list: "offline.card.preparingList", send: "offline.card.sending" }[busy];

  return (
    <Card id="offline" data-testid="offline-card" className="mb-4">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <WifiOff aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
            {t("offline.card.title")}
          </span>
        }
        description={pack?.sessions.length ? t("offline.card.prepared", { time: fmtMoment(locale, pack.preparedAt, pack.timezone) }) : t("offline.card.intro")}
      />
      <div className="space-y-3 px-4 py-3 sm:px-5">
        {!enabled && <Alert tone="warning">{t("offline.card.moduleOff")}</Alert>}
        {!supported && <Alert tone="info">{t("offline.card.unsupported")}</Alert>}
        {device.kind === "otherUser" && <Alert tone="warning">{t("offline.notice.otherUser")}</Alert>}
        {device.kind === "unreadable" && <Alert tone="error">{t("offline.notice.unreadable")}</Alert>}
        {device.kind === "otherInstitution" && (
          <Alert tone="warning">
            {t("offline.card.otherInstitution", { name: device.institutionName, count: device.unsent })}{" "}
            <a href={`/w/${device.slug}/attendance`} className="inline-flex min-h-10 items-center font-semibold underline underline-offset-2">
              {t("offline.card.otherInstitutionOpen", { name: device.institutionName })}
            </a>
          </Alert>
        )}
        {!!pack?.notices.length && (
          <Alert tone="warning">
            {pack.notices.map((n, i) => (
              <p key={i}>{noticeText(t, locale, n)}</p>
            ))}
            <Button variant="secondary" className="mt-2" data-testid="offline-dismiss" onClick={() => void dismiss()}>
              {t("offline.dismiss")}
            </Button>
          </Alert>
        )}

        <div aria-live="polite" className="space-y-3" data-testid="offline-result">
          {progress && (
            <p className="flex items-center gap-2 text-sm text-ink">
              <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
              {t(progress)}
            </p>
          )}
          {message && <Alert tone={message.tone}>{message.text}</Alert>}
          {reports.map((r) => (
            <Report
              key={r.sessionId}
              r={r}
              slug={slug}
              timezone={timezone}
              busy={busy !== null}
              onKeepServer={() => remove(r.sessionId)}
              onDraft={() => void send({ sessionId: r.sessionId, asDraft: true })}
            />
          ))}
        </div>

        {!!pack?.sessions.length && (
          <>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {pack.sessions.map((s) => (
                <li key={s.sessionId} data-testid="offline-card-session" className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <SessionSummary s={s} timezone={pack.timezone} />
                  {s.unsent && <RemoveButton label={t("offline.remove")} ask={t("offline.removeAsk")} testId="offline-card-remove" onRemove={() => remove(s.sessionId)} />}
                </li>
              ))}
            </ul>
            <p className="text-sm font-medium text-ink" data-testid="offline-unsent">
              {pack.unsent ? t("offline.card.unsent", { count: pack.unsent }) : t("offline.card.allSent")}
            </p>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {!!pack?.unsent && (
            <Button onClick={() => void send()} disabled={busy !== null} data-testid="offline-send" aria-describedby="offline-send-hint">
              <Send aria-hidden className="h-4 w-4" />
              {t("offline.card.send")}
            </Button>
          )}
          {enabled && (
            <Button
              variant={pack?.unsent ? "secondary" : "primary"}
              onClick={() => void prepare()}
              disabled={busy !== null || locked || !supported || device.kind === "otherInstitution"}
              data-testid="offline-prepare"
            >
              <DownloadCloud aria-hidden className="h-4 w-4" />
              {t(pack?.sessions.length ? "offline.card.prepareAgain" : "offline.card.prepare")}
            </Button>
          )}
          {!!pack?.sessions.length && (
            <>
              <a href="/offline" className={buttonClass("secondary")} data-testid="offline-open">
                {t("offline.card.open")}
              </a>
              <RemoveButton
                label={t("offline.card.removeAll")}
                ask={pack.unsent ? t("offline.card.removeAllUnsent", { count: pack.unsent }) : t("offline.card.removeAllAsk")}
                testId="offline-remove-all"
                onRemove={removeAll}
              />
            </>
          )}
        </div>
        {!!pack?.unsent && (
          <p id="offline-send-hint" className="text-sm text-ink-muted">
            {t("offline.card.sendHint")}
          </p>
        )}

        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-brand-700">{t("offline.about.title")}</summary>
          <ul className="list-disc space-y-1 pl-5 text-ink">
            {["what", "howLong", "signOut", "protects"].map((k) => (
              <li key={k}>{t(`offline.about.${k}`)}</li>
            ))}
          </ul>
        </details>
      </div>
    </Card>
  );
}

/** What the server said about one register. */
function Report({ r, slug, timezone, busy, onKeepServer, onDraft }: { r: SendReport; slug: string; timezone: string; busy: boolean; onKeepServer: () => Promise<void>; onDraft: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { label, res } = r;
  const open = (
    <Link href={`/w/${slug}/attendance/${r.sessionId}`} className={buttonClass("secondary")}>
      {t("offline.send.openRegister")}
    </Link>
  );
  switch (res.result) {
    case "sent":
      if (!res.draft) return <Alert tone="success">{res.replay ? t("offline.send.replay", { label }) : t("offline.send.sent", { label, time: fmtMoment(locale, res.at, timezone) })}</Alert>;
      return (
        <Alert tone="warning">
          <p>
            {t("offline.send.draft", { label })} {res.left > 0 && t("offline.send.left", { count: res.left })}
          </p>
          <div className="mt-2">{open}</div>
        </Alert>
      );
    case "conflict":
      return <Conflict label={label} submitted={res.submitted} rows={res.rows} open={open} busy={busy} onKeepServer={onKeepServer} />;
    case "roster":
      return (
        <Alert tone="warning">
          <p>{t("offline.send.roster", { label, added: res.added, removed: res.removed })}</p>
          <Button className="mt-2" onClick={onDraft} disabled={busy} data-testid="offline-as-draft">
            {t("offline.send.asDraft")}
          </Button>
        </Alert>
      );
    case "signIn":
      return (
        <Alert tone="error">
          <p>{t("offline.send.signIn")}</p>
          <a href={`/signin?next=${encodeURIComponent(`/w/${slug}/attendance`)}`} className={buttonClass("secondary", "md", "mt-2")}>
            {t("offline.send.signInAgain")}
          </a>
        </Alert>
      );
    case "unreachable":
      return <Alert tone="error">{t("offline.send.unreachable", { label })}</Alert>;
    case "refused":
      return (
        <Alert tone="error">
          <p>{t(`offline.send.${res.reason}`, { label })}</p>
          {res.reason === "module" && <div className="mt-2">{open}</div>}
        </Alert>
      );
  }
}

function Conflict({ label, submitted, rows, open, busy, onKeepServer }: { label: string; submitted: boolean; rows: ConflictRow[]; open: ReactNode; busy: boolean; onKeepServer: () => Promise<void> }) {
  const t = useT();
  const mark = (m: OfflineMark | null) => t(m ? `offline.mark.${m}` : "offline.unmarked");
  return (
    <section role="alert" data-testid="offline-conflict" className="rounded-xl border-2 border-warn bg-warn-50 p-3 text-sm text-ink sm:p-4">
      <h3 className="flex items-start gap-2 text-base font-semibold text-warn">
        <GitCompareArrows aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
        {t("offline.conflict.title", { label })}
      </h3>
      <p className="mt-1">{t(submitted ? "offline.conflict.submitted" : "offline.conflict.draft")}</p>
      {rows.length === 0 ? (
        <p className="mt-2 font-medium">{t("offline.conflict.same")}</p>
      ) : (
        <table className="mt-3 w-full table-fixed rounded-lg border border-line bg-white text-left">
          <caption className="sr-only">{t("offline.conflict.caption")}</caption>
          <thead>
            <tr className="border-b border-line bg-surface text-xs text-ink-muted">
              <th scope="col" className="px-2 py-2">
                {t("offline.conflict.learner")}
              </th>
              <th scope="col" className="w-[28%] px-2 py-2">
                {t("offline.conflict.mine")}
              </th>
              <th scope="col" className="w-[28%] px-2 py-2">
                {t("offline.conflict.server")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.personId} className="border-b border-line align-top last:border-0">
                <th scope="row" className="px-2 py-2 font-medium break-words">
                  {r.displayName ?? t("offline.conflict.unknown")}
                  {r.studentNumber && <span className="block text-xs font-normal text-ink-muted">{t("offline.page.id", { id: r.studentNumber })}</span>}
                </th>
                <td className="px-2 py-2 break-words">{mark(r.mine)}</td>
                <td className="px-2 py-2 break-words">{mark(r.server)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-3 text-ink-muted">{t("offline.conflict.keepServerHint")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={() => void onKeepServer()} disabled={busy} data-testid="offline-keep-server">
          {t("offline.conflict.keepServer")}
        </Button>
        {open}
      </div>
    </section>
  );
}
