"use client";
// Taking registers without a connection. Everything shown here comes from the device copy; nothing
// is sent from this page. The server can't be asked who is using the device, so names are shown
// only until the end of the institution's day (docs/OFFLINE.md).
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronLeft, CircleDashed, ClipboardCheck, ClipboardList, Languages, ListChecks, Loader2, RefreshCw, Smartphone, Wifi, WifiOff } from "lucide-react";
import { Wordmark } from "@/components/brand-client";
import { I18nProvider, useLocale, useT } from "@/components/i18n";
import { Alert, Badge, Button, Card, EmptyState, buttonClass, cx } from "@/components/ui";
import { fmtMoment, noticeText, RemoveButton, SessionSummary } from "@/components/offline/session";
import type { Locale } from "@/lib/i18n";
import { hhmm } from "@/lib/dates";
import { deviceVault, onDeviceChange } from "@/lib/offline/browser";
import { OFFLINE_MESSAGES } from "@/lib/offline/messages";
import { returnPath } from "@/lib/offline/return-path";
import { OFFLINE_MARKS, type OfflineMark } from "@/lib/offline/types";
import { VaultError, type DevicePack, type DeviceSession, type LoadResult, type Vault } from "@/lib/offline/vault";
import { MARK_STYLE } from "@/app/w/[slug]/attendance/badges";

export function OfflineApp() {
  const [locale, setLocale] = useState<Locale | null>(null);
  useEffect(() => {
    const cookie = /(?:^|; )td_locale=(en|km)(?:;|$)/.exec(document.cookie)?.[1] as Locale | undefined;
    setLocale(cookie ?? (navigator.language.startsWith("km") ? "km" : "en"));
  }, []);
  useEffect(() => {
    if (locale) document.documentElement.lang = locale;
  }, [locale]);
  // Before the language is known (and if scripts don't start): both languages, no guess.
  if (!locale)
    return (
      <main className="px-4 py-10 text-center text-ink">
        <Wordmark />
        <p className="mt-4">{OFFLINE_MESSAGES.en["offline.page.title"]}</p>
        <p lang="km">{OFFLINE_MESSAGES.km["offline.page.title"]}</p>
      </main>
    );
  return (
    <I18nProvider locale={locale} messages={OFFLINE_MESSAGES[locale]}>
      <Screen
        onLocale={(l) => {
          document.cookie = `td_locale=${l}; path=/; max-age=31536000; samesite=lax`;
          setLocale(l);
        }}
      />
    </I18nProvider>
  );
}

type View = { kind: "loading" } | { kind: "failed" } | LoadResult;

function Screen({ onLocale }: { onLocale: (l: Locale) => void }) {
  const t = useT();
  const locale = useLocale();
  const vault = useRef<Vault | null>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [message, setMessage] = useState<"finished" | "ended" | null>(null);
  const [online, setOnline] = useState(false);
  const [from, setFrom] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      vault.current = await deviceVault(false);
      setView(vault.current ? await vault.current.load() : { kind: "empty" });
    } catch {
      setView({ kind: "failed" });
    }
  }, []);

  useEffect(() => {
    void load();
    setFrom(returnPath(location.search));
    let live = true;
    // A phone can be on Wi-Fi without reaching TamDan, so ask it. HEAD always goes to the network.
    const net = async () => {
      const ok = navigator.onLine && (await fetch("/offline", { method: "HEAD", cache: "no-store", credentials: "omit" }).then((x) => x.ok, () => false));
      if (live) setOnline(ok);
    };
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      void load();
      void net();
    };
    void net();
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    document.addEventListener("visibilitychange", visible);
    const stop = onDeviceChange(() => void load(), false); // sent, deleted or signed out in another tab
    const minute = setInterval(() => {
      void load(); // the day may end while this is open
      void net();
    }, 60_000);
    return () => {
      live = false;
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      document.removeEventListener("visibilitychange", visible);
      stop();
      clearInterval(minute);
    };
  }, [load]);

  const pack: DevicePack | null = view.kind === "ready" ? view.pack : null;
  const open = pack?.sessions.find((s) => s.sessionId === openId && !s.expired && !s.sent) ?? null;
  const ended = openId !== null && !open;
  useEffect(() => {
    if (!ended) return;
    setOpenId(null);
    setMessage("ended");
  }, [ended]);

  const home = pack ? `/w/${pack.slug}/attendance` : (from ?? "/home");

  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-3 py-2 sm:px-4">
          <Wordmark />
          <label className="inline-flex items-center gap-1.5 text-sm text-ink-muted">
            <Languages aria-hidden className="h-4 w-4" />
            <span className="sr-only">{t("offline.page.language")}</span>
            <select value={locale} onChange={(e) => onLocale(e.target.value as Locale)} data-testid="offline-language" className="min-h-11 rounded-md border border-line bg-white px-2 text-sm text-ink">
              <option value="en">English</option>
              <option value="km">ខ្មែរ</option>
            </select>
          </label>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-2xl px-3 py-4 sm:px-4">
        {open && vault.current ? (
          <Editor
            key={open.sessionId}
            vault={vault.current}
            session={open}
            onBack={(finished) => {
              setOpenId(null);
              setMessage(finished ? "finished" : null);
              void load();
            }}
            onEnded={() => void load()}
          />
        ) : (
          <>
            <h1 className="text-xl font-semibold text-ink">{t("offline.page.title")}</h1>
            {pack && <p className="mt-0.5 text-sm break-words text-ink-muted">{t("offline.page.for", { name: pack.institutionName, time: fmtMoment(locale, pack.preparedAt, pack.timezone) })}</p>}

            <div role="status" data-testid="offline-connection" className={cx("my-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm", online ? "border-brand-100 bg-brand-50 text-ink" : "border-warn/20 bg-warn-50 text-warn")}>
              {online ? <Wifi aria-hidden className="h-4 w-4 shrink-0" /> : <WifiOff aria-hidden className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1">{t(online ? "offline.page.maybeOnline" : "offline.page.noConnection")}</span>
              {/* Full navigation, so the server checks who is signed in. */}
              <a href={home} data-testid="offline-go-online" className={buttonClass(online ? "primary" : "secondary")}>
                {t(pack?.unsent ? "offline.page.goSend" : "offline.page.goOnline")}
              </a>
            </div>

            {message && (
              <Alert tone={message === "finished" ? "success" : "info"} className="mb-4">
                {t(message === "finished" ? "offline.page.finished" : "offline.page.ended")}
              </Alert>
            )}
            {pack?.notices.map((n, i) => (
              <Alert key={i} tone="warning" className="mb-4">
                {noticeText(t, locale, n)}
              </Alert>
            ))}

            {view.kind === "loading" && (
              <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                {t("offline.page.loading")}
              </p>
            )}
            {view.kind === "failed" && (
              <Alert tone="error" title={t("offline.page.failedTitle")}>
                <p>{t("offline.page.failedBody")}</p>
                <Button variant="secondary" className="mt-2" onClick={() => void load()}>
                  <RefreshCw aria-hidden className="h-4 w-4" />
                  {t("offline.retry")}
                </Button>
              </Alert>
            )}
            {view.kind === "unreadable" && <Alert tone="error">{t("offline.notice.unreadable")}</Alert>}
            {(view.kind === "empty" || (pack && !pack.sessions.length)) && (
              <Card>
                <EmptyState icon={ClipboardList} title={t("offline.page.emptyTitle")} body={t("offline.page.emptyBody")} />
              </Card>
            )}

            {!!pack?.sessions.length && (
              <>
                <Card>
                  <ul className="divide-y divide-line">
                    {pack.sessions.map((s) => (
                      <li key={s.sessionId} data-testid="offline-session" className="flex flex-col gap-3 px-4 py-3">
                        <SessionSummary s={s} timezone={pack.timezone} />
                        {!s.sent && !s.expired && (
                          <Button
                            size="lg"
                            className="w-full"
                            data-testid="offline-take"
                            onClick={() => {
                              setMessage(null);
                              setOpenId(s.sessionId);
                              window.scrollTo(0, 0);
                            }}
                          >
                            <ClipboardCheck aria-hidden className="h-5 w-5" />
                            {t(s.marked ? "offline.page.continue" : "offline.page.take")}
                          </Button>
                        )}
                        {s.unsent && (
                          <RemoveButton
                            label={t("offline.remove")}
                            ask={t("offline.removeAsk")}
                            testId="offline-remove"
                            onRemove={async () => {
                              await vault.current?.remove(s.sessionId);
                              await load();
                            }}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </Card>
                <p className="mt-4 text-sm text-ink-muted">{t("offline.page.limit")}</p>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Editor({ vault, session, onBack, onEnded }: { vault: Vault; session: DeviceSession; onBack: (finished: boolean) => void; onEnded: () => void }) {
  const t = useT();
  const [marks, setMarks] = useState(session.marks);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">(session.unsent ? "saved" : "idle");
  const [needAll, setNeedAll] = useState(false);
  const unsaved = useRef<Record<string, OfflineMark>>({});
  const writing = useRef<Promise<boolean> | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());

  useEffect(() => title.current?.focus(), []);

  /** Writes until nothing is left. True when every mark on the screen is on the disk. */
  const flush = useCallback((): Promise<boolean> => {
    writing.current ??= (async () => {
      while (Object.keys(unsaved.current).length) {
        const batch = unsaved.current;
        unsaved.current = {};
        setSaving("saving");
        try {
          await vault.setMarks(session.sessionId, batch);
        } catch (e) {
          unsaved.current = { ...batch, ...unsaved.current };
          setSaving("failed");
          if (e instanceof VaultError) onEnded();
          return false;
        }
        setSaving("saved");
      }
      return true;
    })().finally(() => {
      writing.current = null;
    });
    return writing.current;
  }, [vault, session.sessionId, onEnded]);

  // Every mark is written at once; this covers the moment before the disk confirms it.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (writing.current || Object.keys(unsaved.current).length) e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  const set = (changes: Record<string, OfflineMark>) => {
    setMarks((m) => ({ ...m, ...changes }));
    setNeedAll(false);
    unsaved.current = { ...unsaved.current, ...changes };
    void flush();
  };
  const unmarked = session.learners.filter((l) => !marks[l.personId]);
  const goToUnmarked = () => {
    const el = unmarked[0] && rows.current.get(unmarked[0].personId);
    el?.scrollIntoView({ block: "center" });
    el?.querySelector("button")?.focus({ preventScroll: true });
  };
  const finish = async () => {
    if (unmarked.length) {
      setNeedAll(true);
      goToUnmarked();
      return;
    }
    if (!(await flush())) return;
    try {
      await vault.setFinished(session.sessionId, true);
      onBack(true);
    } catch (e) {
      setSaving("failed");
      if (e instanceof VaultError) onEnded();
    }
  };
  const back = async () => {
    if (await flush()) onBack(false);
  };
  const count = (k: OfflineMark) => session.learners.filter((l) => marks[l.personId] === k).length;

  return (
    <>
      <Button variant="ghost" className="-ml-3" data-testid="offline-back" onClick={() => void back()}>
        <ChevronLeft aria-hidden className="h-4 w-4" />
        {t("offline.page.back")}
      </Button>
      <h1 ref={title} tabIndex={-1} className="text-xl font-semibold break-words text-ink outline-none">
        {session.label}
      </h1>
      <p className="text-sm tabular-nums text-ink-muted">
        {hhmm(session.startTime)}–{hhmm(session.endTime)}
      </p>

      {session.learners.length === 0 ? (
        <Alert tone="info" className="my-4">
          {t("offline.page.emptyRoster")}
        </Alert>
      ) : (
        <>
          <div className="my-3 flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className="min-h-12"
              data-testid="offline-mark-all"
              disabled={!unmarked.length}
              aria-describedby="mark-all-hint"
              onClick={() => set(Object.fromEntries(unmarked.map((l) => [l.personId, "present" as const])))}
            >
              <ListChecks aria-hidden className="h-4 w-4" />
              {t("offline.page.markAll")}
            </Button>
            <Button variant="ghost" className="min-h-12" disabled={!unmarked.length} onClick={goToUnmarked}>
              <ChevronDown aria-hidden className="h-4 w-4" />
              {t("offline.page.jumpNext")}
            </Button>
            <span id="mark-all-hint" className="text-sm text-ink-muted">
              {t("offline.page.markAllHint")}
            </span>
          </div>
          <ul className="space-y-2">
            {session.learners.map((l) => {
              const mark = marks[l.personId];
              return (
                <li
                  key={l.personId}
                  data-testid="offline-learner"
                  ref={(el) => {
                    if (el) rows.current.set(l.personId, el);
                    else rows.current.delete(l.personId);
                  }}
                  className={cx("scroll-mt-4 scroll-mb-52 rounded-xl border bg-white p-3", mark ? "border-line" : cx("border-l-4 border-l-warn", needAll ? "border-warn bg-warn-50/60" : "border-line"))}
                >
                  <p className="font-medium break-words text-ink">{l.displayName}</p>
                  {l.localName && (
                    <p className="text-sm break-words text-ink" lang={/[ក-៿]/.test(l.localName) ? "km" : undefined}>
                      {l.localName}
                    </p>
                  )}
                  <p className="mt-0.5 mb-2 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    {t("offline.page.id", { id: l.studentNumber })}
                    {!mark && (
                      <Badge tone="warn" icon={CircleDashed}>
                        {t("offline.unmarked")}
                      </Badge>
                    )}
                  </p>
                  <div role="group" aria-label={t("offline.page.rowLabel", { name: l.displayName })} className="grid grid-cols-4 gap-1.5">
                    {OFFLINE_MARKS.map((k) => {
                      const s = MARK_STYLE[k];
                      const on = mark === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={on}
                          data-testid={`offline-mark-${k}`}
                          onClick={() => set({ [l.personId]: k })}
                          className={cx(
                            "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg border-2 px-1 py-1 text-[13px] leading-tight font-medium sm:flex-row sm:gap-1.5 sm:text-sm",
                            on ? s.on : cx("bg-white", s.off),
                          )}
                        >
                          <s.Icon aria-hidden className="h-5 w-5 shrink-0" />
                          <span className="max-w-full text-center break-words">{t(`offline.mark.${k}`)}</span>
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="sticky bottom-0 z-30 -mx-3 mt-4 border-t border-line bg-white px-3 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.06)] sm:mx-0 sm:rounded-t-xl sm:border-x">
        <p aria-live="polite" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {OFFLINE_MARKS.map((k) => {
            const s = MARK_STYLE[k];
            return (
              <span key={k} className="inline-flex items-center gap-1 tabular-nums">
                <s.Icon aria-hidden className={cx("h-4 w-4", s.off.split(" ")[0])} />
                {t(`offline.mark.${k}`)} <strong>{count(k)}</strong>
              </span>
            );
          })}
          <span className={cx("inline-flex items-center gap-1 tabular-nums", unmarked.length ? "font-semibold text-warn" : "text-ink-muted")}>
            <CircleDashed aria-hidden className="h-4 w-4" />
            {t("offline.unmarked")} <strong>{unmarked.length}</strong>
          </span>
        </p>
        {needAll && !!unmarked.length && (
          <p role="alert" className="mt-2 text-sm font-medium text-warn">
            {t("offline.page.needAll", { count: unmarked.length })}
          </p>
        )}
        {saving === "failed" ? (
          <Alert tone="error" className="mt-2">
            <p data-testid="offline-save-state">{t("offline.page.saveFailed")}</p>
            <Button variant="secondary" className="mt-2" onClick={() => void flush()}>
              <RefreshCw aria-hidden className="h-4 w-4" />
              {t("offline.retry")}
            </Button>
          </Alert>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p role="status" data-testid="offline-save-state" className="flex min-w-40 flex-1 items-center gap-1.5 text-sm text-ink">
              {saving === "saving" ? <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin" /> : <Smartphone aria-hidden className="h-4 w-4 shrink-0" />}
              {t(saving === "saving" ? "offline.page.saving" : saving === "saved" ? "offline.onDevice" : "offline.page.notStarted")}
            </p>
            <Button size="lg" data-testid="offline-finish" className="max-[420px]:w-full" onClick={() => void finish()}>
              <CheckCircle2 aria-hidden className="h-5 w-5" />
              {t("offline.page.finish")}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
