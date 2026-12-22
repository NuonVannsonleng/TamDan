// Certificate wording: placeholders and how they are filled in. Pure, so the live preview in the
// browser and the server that issues certificates produce exactly the same text.
import { intlLocale, type Locale } from "@/lib/i18n";

export const PLACEHOLDERS = ["name", "number", "event", "programme", "date"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

const KNOWN = new RegExp(`\\{(${PLACEHOLDERS.join("|")})\\}`, "g");

/** Which placeholders a text uses. */
export const usedPlaceholders = (body: string): Set<Placeholder> => new Set([...body.matchAll(KNOWN)].map((m) => m[1] as Placeholder));

/** True when a brace is left over after the known placeholders: an unknown name or a missing brace. */
export const hasUnknownPlaceholder = (body: string): boolean => /[{}]/.test(body.replace(KNOWN, ""));

/** One pass, so a person's name that happens to contain a placeholder is printed as it is. */
export const fillWording = (body: string, values: Record<Placeholder, string>): string => body.replace(KNOWN, (_all, k: Placeholder) => values[k]);

/** The date as printed on a certificate, in the certificate's own language. */
export const printedDate = (iso: string, language: Locale): string =>
  new Intl.DateTimeFormat(intlLocale(language), { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Shown in previews, because the real number is only taken when the certificate is issued. */
export const NUMBER_TO_COME = "CERT-••••••";

/** Codes are 20 characters without look-alikes (no I, L, O, U); groups of five are easier to type. */
export const groupCode = (code: string): string => code.match(/.{1,5}/g)?.join("-") ?? code;
