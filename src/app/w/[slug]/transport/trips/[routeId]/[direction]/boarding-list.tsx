"use client";
// The driver's working list. Each mark is saved on its own, so a driver and an assistant can work
// at the same time; the page then reads the list again to show each other's marks.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleHelp, Loader2, LogOut, Undo2, X, type LucideIcon } from "lucide-react";
import type { ActionResult } from "@/server/errors";
import { ActionForm, SubmitButton } from "@/components/form";
import { useT } from "@/components/i18n";
import { Badge, Card, CardHeader, buttonClass, type BadgeTone } from "@/components/ui";
import type { Mark, MarkResult } from "@/server/services/transport";
import { completeTripAction, markAllOffAction, markRiderAction } from "../../../actions";

export interface ListRider {
  id: string;
  name: string;
  localName: string | null;
  className: string | null;
  mark: Mark;
  markedAt: string | null;
  alightedAt: string | null;
}
export interface ListStop {
  id: string;
  name: string;
  time: string | null;
  riders: ListRider[];
}

const LOOK: Record<Mark, { tone: BadgeTone; icon: LucideIcon }> = {
  unmarked: { tone: "warn", icon: CircleHelp },
  boarded: { tone: "brand", icon: Check },
  not_boarded: { tone: "neutral", icon: X },
  off: { tone: "ok", icon: LogOut },
};
/** Read the list again this often while the trip is under way. */
const REFRESH_MS = 20_000;

export function BoardingList({ slug, tripId, version, open, stops, timeZone }: { slug: string; tripId: string; version: number; open: boolean; stops: ListStop[]; timeZone: string }) {
  const t = useT();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  // Marks saved from this phone, shown until the page has read a list at least as new.
  const [saved, setSaved] = useState<Record<string, MarkResult>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const rows = useRef<Record<string, HTMLLIElement | null>>({});

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [open, router]);

  const view = (r: ListRider): ListRider => {
    const s = saved[r.id];
    return s && s.version > version ? { ...r, mark: s.mark, markedAt: s.markedAt, alightedAt: s.alightedAt } : r;
  };
  const mark = async (r: ListRider, to: Mark) => {
    setBusy((b) => ({ ...b, [r.id]: true }));
    setErrors(({ [r.id]: _old, ...rest }) => rest);
    try {
      const res = await markRiderAction(slug, { tripId, personId: r.id, to, seen: r.mark });
      if (res.ok) setSaved((s) => ({ ...s, [r.id]: res.data }));
      else setErrors((e) => ({ ...e, [r.id]: res.error.message }));
      refresh();
    } catch {
      setErrors((e) => ({ ...e, [r.id]: t("transport.trip.notSaved") }));
    }
    setBusy(({ [r.id]: _done, ...rest }) => rest);
    // The pressed button is gone; keep the place in the list for keyboard and screen reader users.
    rows.current[r.id]?.focus({ preventScroll: true });
  };
  /** A refusal often means the list changed elsewhere, so show the newest one next to the message. */
  const submit = (action: (fd: FormData) => Promise<ActionResult<unknown>>) => async (fd: FormData) => {
    const res = await action(fd);
    if (!res.ok) refresh();
    return res;
  };

  const all = stops.flatMap((s) => s.riders.map(view));
  const count = (m: Mark) => all.filter((r) => r.mark === m).length;
  const onBoard = count("boarded");
  const waiting = refreshing || Object.keys(busy).length > 0;
  // Always 24-hour with Latin digits, so the server and the phone print the same text.
  const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
  const big = (r: ListRider, to: Mark, key: string, variant: "primary" | "secondary", Icon: LucideIcon) => (
    <button type="button" disabled={!!busy[r.id]} onClick={() => mark(r, to)} aria-label={t("transport.trip.forRider", { action: t(key), name: r.name })} className={buttonClass(variant, "lg", "min-h-14 w-full px-2!")}>
      <Icon aria-hidden className="h-5 w-5 shrink-0" />
      {t(key)}
    </button>
  );
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="version" value={version} />
    </>
  );

  return (
    <>
      {open && all.length > 0 && (
        <p aria-live="polite" className="flex flex-wrap gap-x-4 gap-y-1 rounded-2xl border border-line bg-card card-shadow px-4 py-3 text-base font-medium text-ink tabular-nums">
          <span className={count("unmarked") ? "text-warn" : undefined}>{t("transport.trip.unmarked", { n: count("unmarked") })}</span>
          <span>{t("transport.trip.onBoard", { n: onBoard })}</span>
          <span>{t("transport.trip.off", { n: count("off") })}</span>
          <span>{t("transport.trip.notBoarded", { n: count("not_boarded") })}</span>
        </p>
      )}
      {stops.map((s) => (
        <Card key={s.id} aria-labelledby={`stop-${s.id}`}>
          <CardHeader id={`stop-${s.id}`} title={[s.time, s.name].filter(Boolean).join(" · ")} description={t("transport.trip.riders", { n: s.riders.length })} />
          <ul className="divide-y divide-line">
            {s.riders.map(view).map((r) => (
              <li
                key={r.id}
                ref={(el) => {
                  rows.current[r.id] = el;
                }}
                tabIndex={-1}
                className="space-y-3 px-4 py-4 sm:px-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold break-words text-ink">
                      {r.name}
                      {r.localName ? ` · ${r.localName}` : ""}
                    </h3>
                    {r.className && <p className="text-sm break-words text-ink-muted">{r.className}</p>}
                  </div>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {busy[r.id] && <Loader2 aria-label={t("common.saving")} className="h-4 w-4 animate-spin text-ink-muted" />}
                    <Badge tone={LOOK[r.mark].tone} icon={LOOK[r.mark].icon}>
                      {t(`transport.trip.mark.${r.mark}`)}
                    </Badge>
                    {r.mark === "boarded" && r.markedAt && <span className="text-ink-muted tabular-nums">{t("transport.trip.since", { time: clock(r.markedAt) })}</span>}
                    {r.mark === "off" && r.alightedAt && <span className="text-ink-muted tabular-nums">{t("transport.trip.at", { time: clock(r.alightedAt) })}</span>}
                  </span>
                </div>
                {errors[r.id] && (
                  <p role="alert" className="text-sm font-medium text-danger">
                    {errors[r.id]}
                  </p>
                )}
                {open && r.mark === "unmarked" && (
                  <div className="grid grid-cols-2 gap-3">
                    {big(r, "boarded", "transport.trip.board", "primary", Check)}
                    {big(r, "not_boarded", "transport.trip.notBoard", "secondary", X)}
                  </div>
                )}
                {open && r.mark !== "unmarked" && (
                  <div className="flex flex-wrap gap-3">
                    {r.mark === "boarded" && <div className="min-w-40 flex-1">{big(r, "off", "transport.trip.getOff", "primary", LogOut)}</div>}
                    <button
                      type="button"
                      disabled={!!busy[r.id]}
                      onClick={() => mark(r, r.mark === "off" ? "boarded" : "unmarked")}
                      aria-label={t("transport.trip.forRider", { action: t("transport.trip.undo"), name: r.name })}
                      className={buttonClass("secondary", "md", r.mark === "boarded" ? "min-h-14" : undefined)}
                    >
                      <Undo2 aria-hidden className="h-4 w-4" />
                      {t("transport.trip.undo")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {open && (
        <Card className="space-y-4 p-4 sm:p-5">
          {onBoard > 1 && (
            <ActionForm action={submit(markAllOffAction)} confirm={t("transport.trip.allOffConfirm", { n: onBoard })}>
              {hidden}
              <fieldset disabled={waiting}>
                <SubmitButton variant="secondary" size="lg" className="min-h-14 w-full">
                  <LogOut aria-hidden className="h-5 w-5" />
                  {t("transport.trip.allOff")}
                </SubmitButton>
              </fieldset>
            </ActionForm>
          )}
          <ActionForm action={submit(completeTripAction)}>
            {hidden}
            <p className="mb-3 text-sm text-ink-muted">{t("transport.trip.completeIntro")}</p>
            <fieldset disabled={waiting}>
              <SubmitButton size="lg" className="min-h-14 w-full">
                {t("transport.trip.complete")}
              </SubmitButton>
            </fieldset>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
