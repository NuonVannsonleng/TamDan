import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { createT, isLocale, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { getCurrentUser } from "./auth/session";

export const LOCALE_COOKIE = "td_locale";

export const getLocale = cache(async (): Promise<Locale> => {
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(c)) return c;
  const u = await getCurrentUser();
  if (u && isLocale(u.locale)) return u.locale;
  return "en";
});

export const getT = cache(async () => createT(messagesFor(await getLocale())));
