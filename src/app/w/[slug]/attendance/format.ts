// Date/time display helpers. ISO dates (YYYY-MM-DD) are calendar dates in the institution's time
// zone, so they are formatted as UTC midnight to avoid shifting a day.
import { intlLocale, type Locale } from "@/lib/i18n";

export function fmtDate(locale: Locale, iso: string, style: "full" | "long" | "medium" = "medium"): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: style, timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
}

export function fmtWeekdayDate(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
}

export function fmtDateTime(locale: Locale, d: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(d));
}

export function fmtTime(locale: Locale, d: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(d));
}

export const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
