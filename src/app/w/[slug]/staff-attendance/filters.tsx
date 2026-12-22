// Small GET-form pieces shared by the daily sheet and the monthly summary. Server-safe.
import { fieldCls } from "../students/people-ui";

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
/** A month up to this one, or null. */
export const validMonth = (s: string | undefined, thisMonth: string) => (s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && s <= thisMonth ? s : null);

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
