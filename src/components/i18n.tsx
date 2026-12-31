"use client";
import { createContext, use, useContext, useMemo, type ReactNode } from "react";
import { createT, type Locale, type Messages, type TFn } from "@/lib/i18n";

const Ctx = createContext<{ t: TFn; locale: Locale }>({ t: (k) => k, locale: "en" });

type Wording = Record<string, Messages | Promise<Messages>>;
const downloaded: Wording = {};

async function download(src: string): Promise<Messages> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(src);
      if (!r.ok) throw new Error(`The text of this page answered ${r.status}`);
      return (downloaded[src] = (await r.json()) as Messages);
    } catch (e) {
      if (i === 4) {
        delete downloaded[src]; // the next page may try again
        throw e;
      }
      await new Promise((r) => setTimeout(r, i * 1000));
    }
  }
}

/** The text from the language file `src`. Until it is here, the page shows as the server made it. */
function useWording(src: string): Messages {
  const all = typeof window === "undefined" ? (globalThis as { __tdWording?: Wording }).__tdWording! : downloaded;
  const found = (all[src] ??= download(src));
  return found instanceof Promise ? use(found) : found;
}

export function I18nFile({ locale, src, children }: { locale: Locale; src: string; children: ReactNode }) {
  return (
    <I18nProvider locale={locale} messages={useWording(src)}>
      {children}
    </I18nProvider>
  );
}

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const value = useMemo(() => ({ t: createT(messages), locale }), [messages, locale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useT() {
  return useContext(Ctx).t;
}
export function useLocale() {
  return useContext(Ctx).locale;
}
