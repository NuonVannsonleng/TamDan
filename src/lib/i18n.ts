// Translation helpers shared by server and client. All interface text lives in messages/*.json.
// Missing Khmer strings fall back to English.
import { en, km } from "../../messages";

export const LOCALES = ["en", "km"] as const;
export type Locale = (typeof LOCALES)[number];
export type Messages = Record<string, string>;

const flatten = (o: Record<string, unknown>, prefix = "", out: Messages = {}): Messages => {
  for (const [k, v] of Object.entries(o)) {
    if (k.startsWith("_")) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
};

const merge = (files: object[]) => files.reduce<Messages>((acc, f) => flatten(f as Record<string, unknown>, "", acc), {});
const EN = merge(en);
const KM = merge(km);

export function messagesFor(locale: Locale): Messages {
  return locale === "km" ? { ...EN, ...KM } : EN;
}

export type TFn = (key: string, vars?: Record<string, string | number | null | undefined>) => string;

export function createT(messages: Messages): TFn {
  return (key, vars) => {
    let s = messages[key];
    if (s === undefined) {
      if (process.env.NODE_ENV !== "production" && key.includes(".") && !key.includes(" ")) {
        // Visible marker for missing keys during development.
        return key;
      }
      return key;
    }
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v == null ? "" : String(v));
    return s;
  };
}

export function isLocale(x: unknown): x is Locale {
  return x === "en" || x === "km";
}

/** Locale-aware formatting. Khmer uses km-KH formats; numbers keep Latin digits for clarity. */
export function intlLocale(locale: Locale) {
  return locale === "km" ? "km-KH" : "en-GB";
}
