// All interface text of both languages. Server only in practice: the browser gets one language as a file
// (src/server/wording.ts), so nothing that runs in the browser may import this.
// Missing Khmer strings fall back to English.
import { en, km } from "../../messages";
import type { Locale, Messages } from "./i18n";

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
