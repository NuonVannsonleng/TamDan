import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter/opsz.css"; // with the optical size axis: large headings get their own drawing
import "@fontsource-variable/noto-sans-khmer";
import "./globals.css";
import { I18nFile } from "@/components/i18n";
import { cookies } from "next/headers";
import { preload } from "react-dom";
import { getLocale } from "@/server/i18n";
import { wordingFile } from "@/server/wording";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSync } from "@/components/theme";
import { ToastProvider } from "@/components/toast";
import { THEME_COOKIE, asTheme } from "@/lib/theme";

export const metadata: Metadata = {
  title: { default: "TamDan", template: "%s · TamDan" },
  description: "Education management for schools, universities and training centers.",
  applicationName: "TamDan",
  appleWebApp: { capable: true, title: "TamDan", statusBarStyle: "default" },
  icons: { icon: "/icons/icon.svg", apple: "/icons/apple-icon" },
};

export const viewport: Viewport = {
  themeColor: "#122746",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const wording = wordingFile(locale).src;
  preload(wording, { as: "fetch", crossOrigin: "anonymous" });
  const theme = asTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    // The choice is in the first HTML, so no page flashes in the wrong colours.
    <html lang={locale} data-scroll-behavior="smooth" data-theme={theme === "system" ? undefined : theme} suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        <I18nFile locale={locale} src={wording}>
          <ToastProvider>{children}</ToastProvider>
        </I18nFile>
        <ThemeSync />
        <ServiceWorker />
      </body>
    </html>
  );
}
