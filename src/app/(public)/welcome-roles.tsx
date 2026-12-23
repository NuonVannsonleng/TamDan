"use client";
// Who can do what, one person at a time. Follows the tabs pattern: arrow keys move between people.
import { useRef, useState } from "react";
import { BedDouble, BookOpenCheck, Bus, CalendarCheck, CalendarDays, CalendarOff, CalculatorIcon, ClipboardCheck, FileSignature, FileText, GraduationCap, LayoutDashboard, LibraryBig, Megaphone, ReceiptText, Settings, ShieldCheck, Upload, UserPlus, Wallet, WifiOff, type LucideIcon } from "lucide-react";
import { useT } from "@/components/i18n";
import { cx } from "@/components/ui";

const ROLES: { key: string; can: LucideIcon[] }[] = [
  { key: "leader", can: [LayoutDashboard, UserPlus, Megaphone, Settings] },
  { key: "teacher", can: [ClipboardCheck, WifiOff, BookOpenCheck, CalendarDays] },
  { key: "family", can: [CalendarCheck, GraduationCap, Wallet, ShieldCheck] },
  { key: "office", can: [Upload, FileText, CalendarDays, GraduationCap] },
  { key: "finance", can: [ReceiptText, CalendarOff, FileSignature, CalculatorIcon] },
  { key: "services", can: [LibraryBig, Bus, BedDouble, CalendarDays] },
];

export function WelcomeRoles() {
  const t = useT();
  const [at, setAt] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const role = ROLES[at];
  const go = (i: number) => {
    const next = (i + ROLES.length) % ROLES.length;
    setAt(next);
    tabs.current[next]?.focus();
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-14">
      <div
        role="tablist"
        aria-label={t("welcome.roles.title")}
        aria-orientation="vertical"
        className="relative grid grid-cols-2 gap-1 sm:grid-cols-3 lg:block"
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
          if (e.key === "Home" || e.key === "End") go(e.key === "Home" ? 0 : ROLES.length - 1);
          else if (step) go(at + step);
          else return;
          e.preventDefault();
        }}
      >
        {/* The highlight slides to the chosen person. One column only; on a phone each button has its own. */}
        <span aria-hidden className="absolute inset-x-0 top-0 hidden h-14 rounded-xl bg-navy-900 transition-transform duration-300 ease-out lg:block" style={{ transform: `translateY(${at * 3.5}rem)` }} />
        {ROLES.map((r, i) => (
          <button
            key={r.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`role-${r.key}`}
            aria-selected={i === at}
            aria-controls="role-panel"
            tabIndex={i === at ? 0 : -1}
            onClick={() => setAt(i)}
            className={cx("relative min-h-12 w-full rounded-xl px-4 text-left font-medium lg:h-14", i === at ? "text-white max-lg:bg-navy-900" : "text-ink hover:text-brand-700 max-lg:bg-white")}
          >
            {t(`welcome.roles.${r.key}.name`)}
          </button>
        ))}
      </div>
      <div key={role.key} role="tabpanel" id="role-panel" aria-labelledby={`role-${role.key}`} tabIndex={0} className="animate-fade lg:py-2">
        <p className="max-w-2xl text-xl font-medium leading-snug tracking-tight text-navy-900 sm:text-2xl">{t(`welcome.roles.${role.key}.line`)}</p>
        <ul className="mt-6 grid gap-x-10 gap-y-5 sm:grid-cols-2">
          {role.can.map((Icon, i) => (
            <li key={i} className="flex gap-3">
              <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />
              <span className="max-w-[34ch]">{t(`welcome.roles.${role.key}.can${i + 1}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
