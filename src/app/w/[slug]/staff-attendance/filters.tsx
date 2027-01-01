// Small GET-form pieces shared by the daily sheet and the monthly summary. Server-safe.
import { intlLocale, type Locale } from "@/lib/i18n";
import { fieldCls } from "../students/people-ui";

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
/** A month up to this one, or null. */
export const validMonth = (s: string | undefined, thisMonth: string) => (s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && s <= thisMonth ? s : null);

/** The last two years, newest first. An older month from the address stays in the list. */
export function recentMonths(thisMonth: string, chosen: string): string[] {
  const [y, m] = thisMonth.split("-").map(Number);
  const list = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  return list.includes(chosen) ? list : [...list, chosen];
}

/** A list instead of a month field: Firefox and Safari on a computer have no picker for months. */
export function MonthSelect({ value, thisMonth, label, locale }: { value: string; thisMonth: string; label: string; locale: Locale }) {
  const name = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div>
      <label htmlFor="sa-month" className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <select id="sa-month" key={value} name="month" defaultValue={value} className={fieldCls}>
        {recentMonths(thisMonth, value).map((m) => (
          <option key={m} value={m}>
            {name.format(new Date(`${m}-01T00:00:00Z`))}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CampusSelect({ campuses, value, label, all }: { campuses: { id: string; name: string }[]; value: string; label: string; all: string }) {
  if (campuses.length < 2) return null;
  return (
    <div>
      <label htmlFor="sa-campus" className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <select id="sa-campus" name="campus" defaultValue={value} className={fieldCls}>
        <option value="">{all}</option>
        {campuses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </div>
  );
}
