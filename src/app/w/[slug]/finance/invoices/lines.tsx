// Charges, scholarships and due dates of an invoice or a preview. Works on server and client.
import type { TFn } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { fmtDate } from "./ui";

export const cellTh = "border-b border-line bg-surface px-3 py-2 text-left text-xs font-semibold text-ink-muted print:border-black print:bg-white print:px-1.5 print:py-1 print:text-black";
export const cellTd = "border-b border-line px-3 py-2 align-top print:border-gray-400 print:px-1.5 print:py-1";
const amount = "whitespace-nowrap text-right tabular-nums";

export function InvoiceLines({ lines, currency, totalMinor, t }: { lines: { kind: "charge" | "scholarship"; description: string; amountMinor: number }[]; currency: string; totalMinor: number; t: TFn }) {
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="mb-1 text-left text-sm font-semibold text-ink">{t("fees.lines.title")}</caption>
      <thead>
        <tr>
          <th scope="col" className={cellTh}>
            {t("fees.lines.description")}
          </th>
          <th scope="col" className={`${cellTh} text-right`}>
            {t("fees.lines.amount")}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i}>
            <td className={`${cellTd} break-words`}>
              {l.description}
              {l.kind === "scholarship" && <span className="block text-xs text-ink-muted">{t("fees.lines.scholarship")}</span>}
            </td>
            <td className={`${cellTd} ${amount}`}>{formatMoney(l.amountMinor, currency)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" className="px-3 py-2 text-left font-semibold print:px-1.5">
            {t("fees.amounts.total")}
          </th>
          <td className={`px-3 py-2 font-semibold print:px-1.5 ${amount}`}>{formatMoney(totalMinor, currency)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

export function ScheduleList({ installments, currency, t, locale }: { installments: { dueDate: string; amountMinor: number }[]; currency: string; t: TFn; locale: string }) {
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="mb-1 text-left text-sm font-semibold text-ink">{t("fees.schedule.title")}</caption>
      <thead>
        <tr>
          <th scope="col" className={cellTh}>
            {t("fees.schedule.dueDate")}
          </th>
          <th scope="col" className={`${cellTh} text-right`}>
            {t("fees.lines.amount")}
          </th>
        </tr>
      </thead>
      <tbody>
        {installments.map((s) => (
          <tr key={s.dueDate}>
            <td className={cellTd}>{fmtDate(s.dueDate, locale)}</td>
            <td className={`${cellTd} ${amount}`}>{formatMoney(s.amountMinor, currency)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
