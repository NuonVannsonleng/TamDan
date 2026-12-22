// The offline page can't ask the server for a language, so it carries its own texts in both.
import en from "../../../messages/en/offline.json";
import km from "../../../messages/km/offline.json";
import type { Locale, Messages } from "@/lib/i18n";

const flat = (o: object, prefix: string, out: Messages = {}): Messages => {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string") out[prefix + k] = v;
    else flat(v as object, `${prefix}${k}.`, out);
  }
  return out;
};

const EN = flat(en.offline, "offline.");
export const OFFLINE_MESSAGES: Record<Locale, Messages> = { en: EN, km: { ...EN, ...flat(km.offline, "offline.") } };
