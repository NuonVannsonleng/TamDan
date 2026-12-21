// Registration display helpers. Pure functions: safe on server and client.
import type { TFn } from "@/lib/i18n";
import type { MeetingTime, Reason, WindowPhase } from "@/server/services/registration";
import type { BadgeTone } from "@/components/ui";

export const PHASE_TONE: Record<WindowPhase, BadgeTone> = { upcoming: "navy", open: "ok", drop_only: "warn", closed: "neutral" };

/** Translate one failed check ("Clashes with ENG101 Mon 09:00"). */
export function reasonText(t: TFn, r: Pick<Reason, "key" | "vars">): string {
  const vars: Record<string, string | number> = { ...(r.vars ?? {}) };
  if (typeof r.vars?.weekday === "number") vars.day = t(`weekday.short${r.vars.weekday}`);
  return t(r.key, vars);
}

/** "Mon 09:00–10:30 · Wed 09:00–10:30" */
export function meetingText(t: TFn, meetings: MeetingTime[]): string {
  return meetings.map((m) => `${t(`weekday.short${m.weekday}`)} ${m.start}–${m.end}`).join(" · ");
}

export const fmtCredits = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(Math.round(n * 100) / 100));

/** A timestamp in the institution's time zone. */
export function fmtInstant(d: Date | string, locale: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(d));
}

export const newRequestKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
