import "server-only";
import { createHash } from "node:crypto";
import { LOCALES, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";

// Each language is one file (src/app/i18n/[file]/route.ts) that the browser downloads once and keeps. Its name
// changes with its content. Pages only name it: with the text inside, every page was half a megabyte larger.
const files = Object.fromEntries(
  LOCALES.map((l) => {
    const body = JSON.stringify(messagesFor(l));
    return [l, { body, src: `/i18n/${l}-${createHash("sha256").update(body).digest("hex").slice(0, 16)}.json` }];
  }),
) as Record<Locale, { body: string; src: string }>;

// While a page is made on the server, src/components/i18n.tsx finds the text here instead of downloading it.
(globalThis as { __tdWording?: Record<string, unknown> }).__tdWording = Object.fromEntries(LOCALES.map((l) => [files[l].src, messagesFor(l)]));

export const wordingFile = (locale: Locale) => files[locale];
