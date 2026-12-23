import Link from "next/link";
import { cx } from "@/components/ui";
import type { TFn } from "@/lib/i18n";

const url = (path: string, q: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]])));
  return s.size ? `${path}?${s}` : path;
};

/** Search box and filter links above an operator list. */
export function ListFilters({ path, q, filter, filters, labelPrefix, searchLabel, t }: { path: string; q: string; filter: string; filters: readonly string[]; labelPrefix: string; searchLabel: string; t: TFn }) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <form action={path} role="search" className="flex w-full max-w-md items-end gap-2">
        <input type="hidden" name="filter" value={filter} />
        <div className="min-w-0 flex-1">
          <label htmlFor="q" className="mb-1 block text-sm font-medium">
            {searchLabel}
          </label>
          <input id="q" name="q" type="search" defaultValue={q} className="block min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-base sm:text-sm" />
        </div>
        <button className="min-h-11 rounded-lg border border-line bg-white px-4 text-sm font-medium">{t("common.search")}</button>
      </form>
      <nav aria-label={t("common.filter")} className="flex flex-wrap gap-1 text-sm">
        {filters.map((f) => (
          <Link
            key={f}
            href={url(path, { filter: f, q })}
            aria-current={f === filter ? "true" : undefined}
            className={cx("inline-flex min-h-10 items-center rounded-full border px-3", f === filter ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white")}
          >
            {t(`${labelPrefix}.${f}`)}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function Pager({ path, q, filter, page, pageSize, total, t }: { path: string; q: string; filter: string; page: number; pageSize: number; total: number; t: TFn }) {
  if (total <= pageSize) return null;
  const link = "inline-flex min-h-11 items-center text-sm text-brand-700 underline";
  return (
    <nav aria-label={t("platform.pages")} className="mt-4 flex gap-4">
      {page > 1 && (
        <Link className={link} href={url(path, { filter, q, page: page - 1 })}>
          {t("common.previous")}
        </Link>
      )}
      {page * pageSize < total && (
        <Link className={link} href={url(path, { filter, q, page: page + 1 })}>
          {t("common.next")}
        </Link>
      )}
    </nav>
  );
}
