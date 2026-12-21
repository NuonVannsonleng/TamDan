"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createT, type Locale, type Messages, type TFn } from "@/lib/i18n";

const Ctx = createContext<{ t: TFn; locale: Locale }>({ t: (k) => k, locale: "en" });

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
