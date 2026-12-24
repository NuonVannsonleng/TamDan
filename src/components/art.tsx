// Small drawings for empty pages. They are made of the shapes of the logo: straight sheets like the T,
// and the leaf inside the D. Decoration only, so they are hidden from screen readers. Server-safe.
import type { ReactNode } from "react";
import {
  Award,
  Ban,
  BookCopy,
  BookMarked,
  BookOpen,
  BookOpenCheck,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CheckCircle2,
  CircleCheckBig,
  ClipboardCheck,
  ClipboardList,
  ClipboardX,
  EyeOff,
  FileSignature,
  FileText,
  GraduationCap,
  History,
  Inbox,
  KeyRound,
  LibraryBig,
  ListChecks,
  ListPlus,
  Lock,
  MailPlus,
  MailX,
  Megaphone,
  Newspaper,
  PackageCheck,
  ReceiptText,
  ScrollText,
  Search,
  SearchX,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserRoundCheck,
  UserRoundX,
  UserSearch,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type Scene = "people" | "paper" | "books" | "calendar" | "search" | "lock" | "award" | "post" | "done";

const SCENES: [Scene, LucideIcon[]][] = [
  ["people", [Users, UsersRound, UserRoundCheck, UserRoundX, UserSearch]],
  ["paper", [FileText, ReceiptText, ScrollText, ClipboardList, ClipboardCheck, ClipboardX, FileSignature, History, ListChecks, ListPlus]],
  ["books", [BookOpen, BookOpenCheck, BookCopy, BookMarked, LibraryBig]],
  ["calendar", [CalendarDays, CalendarClock, CalendarCheck, CalendarOff]],
  ["search", [Search, SearchX]],
  ["lock", [ShieldAlert, ShieldOff, ShieldCheck, Lock, EyeOff, KeyRound, Ban]],
  ["award", [Award, GraduationCap]],
  ["post", [Inbox, Megaphone, Send, MailPlus, MailX, Newspaper]],
  ["done", [CheckCircle2, CircleCheckBig, PackageCheck]],
];
const BY_ICON = new Map(SCENES.flatMap(([scene, icons]) => icons.map((i) => [i, scene] as const)));

/** The leaf of the D: two quarter circles, `s` wide, standing on its lower left point. */
const leaf = (x: number, y: number, s: number) => `M${x} ${y}A${s} ${s} 0 0 1 ${x + s} ${y - s}A${s} ${s} 0 0 1 ${x} ${y}Z`;
const flip = (x: number, y: number, s: number) => `M${x} ${y}A${s} ${s} 0 0 0 ${x - s} ${y - s}A${s} ${s} 0 0 0 ${x} ${y}Z`;

const tint = "fill-brand-100";
const blue = "fill-brand-600";
const cyan = "fill-cyan";
const dark = "fill-heading";
const sheet = "fill-card stroke-brand-600";
const lines = "stroke-brand-100";

const person = (x: number, y: number, r: number, cls: string) => (
  <g className={cls}>
    <circle cx={x} cy={y} r={r} />
    <path d={`M${x - r * 1.9} ${y + r * 3.6}a${r * 1.9} ${r * 2.2} 0 0 1 ${r * 3.8} 0z`} />
  </g>
);

const DRAWINGS: Record<Scene, ReactNode> = {
  people: (
    <>
      {person(50, 50, 10, blue)}
      {person(110, 50, 10, cyan)}
      <g className="stroke-card" strokeWidth={4}>
        {person(80, 40, 14, dark)}
      </g>
    </>
  ),
  paper: (
    <>
      <rect x="62" y="16" width="50" height="66" rx="6" transform="rotate(9 87 49)" className={cyan} />
      <rect x="50" y="18" width="52" height="68" rx="6" strokeWidth={3} className={sheet} />
      <path d="M61 34h18" strokeWidth={5} className="stroke-brand-600" />
      <path d="M61 47h30M61 58h30M61 69h19" strokeWidth={4} className={lines} />
    </>
  ),
  books: (
    <>
      <rect x="44" y="74" width="72" height="13" rx="3" className={dark} />
      <rect x="50" y="60" width="62" height="13" rx="3" className={blue} />
      <rect x="46" y="46" width="60" height="13" rx="3" className={cyan} />
      <path d="M52 80.500h12M58 66.500h12M54 52.500h12" strokeWidth={3} className="stroke-card/80" />
      <path d="M76 44C70 37 62 35 53 36V17c9-1 17 1 23 8 6-7 14-9 23-8v19c-9-1-17 1-23 8Z" strokeWidth={3} className={sheet} />
      <path d="M76 26v17" strokeWidth={3} className="stroke-brand-600" />
    </>
  ),
  calendar: (
    <>
      <rect x="46" y="22" width="68" height="64" rx="8" strokeWidth={3} className={sheet} />
      <path d="M46 40V30a8 8 0 0 1 8-8h52a8 8 0 0 1 8 8v10z" className={blue} />
      <path d="M62 16v11M98 16v11" strokeWidth={5} className="stroke-heading" />
      <g className={tint}>
        <circle cx="62" cy="53" r="5" />
        <circle cx="80" cy="53" r="5" />
        <circle cx="98" cy="53" r="5" />
        <circle cx="62" cy="71" r="5" />
      </g>
      <circle cx="80" cy="71" r="7" className={cyan} />
    </>
  ),
  search: (
    <>
      <rect x="42" y="20" width="62" height="17" rx="6" className={tint} />
      <rect x="42" y="43" width="40" height="17" rx="6" className={tint} />
      <rect x="42" y="66" width="50" height="17" rx="6" className={tint} />
      <path d="M103 70l15 16" strokeWidth={8} className="stroke-heading" />
      <circle cx="91" cy="56" r="19" strokeWidth={5} className={sheet} />
      <path d="M81 54a10 10 0 0 1 9-8" strokeWidth={4} className="stroke-cyan" />
    </>
  ),
  lock: (
    <>
      <path d="M64 48V35a16 16 0 0 1 32 0v13" strokeWidth={6} className="stroke-heading" />
      <rect x="51" y="45" width="58" height="42" rx="9" className={blue} />
      <circle cx="80" cy="62" r="6" className="fill-white" />
      <path d="M80 64v10" strokeWidth={5} className="stroke-white" />
    </>
  ),
  award: (
    <>
      <path d="M68 56l-9 32 13-6 8 9 4-32z" className={cyan} />
      <path d="M92 56l9 32-13-6-8 9-4-32z" className={dark} />
      <circle cx="80" cy="41" r="25" className={blue} />
      <circle cx="80" cy="41" r="17" className="fill-card" />
      <path d="M80 30l3.300 6.900 7.500 1-5.500 5.200 1.400 7.500-6.700-3.700-6.700 3.700 1.400-7.500-5.500-5.200 7.500-1z" className={cyan} />
    </>
  ),
  post: (
    <>
      <rect x="55" y="16" width="50" height="50" rx="5" strokeWidth={3} className={sheet} />
      <path d="M65 29h20" strokeWidth={5} className="stroke-brand-600" />
      <path d="M65 40h30" strokeWidth={4} className={lines} />
      <path d="M44 46l36 24 36-24v35a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6z" className={blue} />
      <path d="M46 85l25-21M114 85L89 64" strokeWidth={3} className="stroke-white/60" />
    </>
  ),
  done: (
    <>
      <circle cx="80" cy="52" r="31" className={blue} />
      <path d="M66 53l10 10 19-21" strokeWidth={7} className="stroke-white" />
      <circle cx="38" cy="34" r="4" className={cyan} />
      <circle cx="121" cy="26" r="5" className={cyan} />
      <circle cx="49" cy="18" r="3" className={dark} />
      <circle cx="127" cy="45" r="3" className={dark} />
    </>
  ),
};

export function EmptyArt({ scene, icon: Icon, className }: { scene?: Scene; icon?: LucideIcon; className?: string }) {
  const s = scene ?? (Icon && BY_ICON.get(Icon));
  return (
    <span aria-hidden className={`relative inline-block h-[6.500rem] w-40 ${className ?? ""}`}>
      <svg viewBox="0 0 160 104" fill="none" strokeLinecap="round" strokeLinejoin="round" className="empty-art h-full w-full">
        <path d="M14 88h132" strokeWidth={3} className="stroke-line" />
        <path d={flip(34, 88, 24)} className={cyan} />
        <path d={leaf(30, 88, 16)} className={tint} />
        <path d={leaf(126, 88, 26)} className={tint} />
        <path d={flip(130, 88, 15)} className={blue} />
        {s ? <g>{DRAWINGS[s]}</g> : <rect x="50" y="24" width="60" height="60" rx="16" className={blue} />}
      </svg>
      {!s && Icon && <Icon className="absolute left-1/2 top-[2.375rem] h-8 w-8 -translate-x-1/2 text-white" />}
    </span>
  );
}
