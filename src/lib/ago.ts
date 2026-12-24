import { daysBetween, todayInTz } from "./dates";
import { intlLocale, type Locale } from "./i18n";

/** "5 min ago", "yesterday", then the date: how old a post is, in the institution's time zone. */
export function timeAgo(locale: Locale, when: Date | string, tz: string, justNow: string, now = new Date()): string {
  const d = new Date(when);
  const rel = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: "auto", style: "short" });
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (minutes < 1) return justNow;
  if (minutes < 60) return rel.format(-minutes, "minute");
  const days = daysBetween(todayInTz(tz, d), todayInTz(tz, now));
  if (days < 1) return rel.format(-Math.floor(minutes / 60), "hour");
  if (days < 7) return rel.format(-days, "day");
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: tz }).format(d);
}
