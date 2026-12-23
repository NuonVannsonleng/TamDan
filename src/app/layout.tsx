import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter/opsz.css"; // with the optical size axis: large headings get their own drawing
import "@fontsource-variable/noto-sans-khmer";
import "./globals.css";
import { I18nProvider } from "@/components/i18n";
import { getLocale } from "@/server/i18n";
import { messagesFor } from "@/lib/i18n";
import { ServiceWorker } from "@/components/service-worker";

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
  return (
    <html lang={locale} data-scroll-behavior="smooth">
      <body className="min-h-dvh antialiased">
        <I18nProvider locale={locale} messages={messagesFor(locale)}>
          {children}
        </I18nProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
