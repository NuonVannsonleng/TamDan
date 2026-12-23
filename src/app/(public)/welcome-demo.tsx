"use client";
// A small working register: what one mark in the classroom means for the director and for a parent.
// Example names only; nothing is sent or saved. It plays once when it scrolls into view and stops
// for good as soon as the visitor touches it.
import { useEffect, useRef, useState } from "react";
import { Check, Clock, FileCheck2, X, type LucideIcon } from "lucide-react";
import { useT } from "@/components/i18n";
import { cx } from "@/components/ui";

type Mark = "present" | "late" | "absent" | "excused";
const MARKS: { key: Mark; Icon: LucideIcon; on: string; off: string; bar: string }[] = [
  { key: "present", Icon: Check, on: "border-ok-solid bg-ok-solid text-white", off: "border-line text-ok hover:border-ok", bar: "bg-ok-solid" },
  { key: "late", Icon: Clock, on: "border-warn-solid bg-warn-solid text-white", off: "border-line text-warn hover:border-warn", bar: "bg-warn-solid" },
  { key: "absent", Icon: X, on: "border-danger-solid bg-danger-solid text-white", off: "border-line text-danger hover:border-danger", bar: "bg-danger-solid" },
  { key: "excused", Icon: FileCheck2, on: "border-navy-800 bg-navy-800 text-white", off: "border-line text-heading hover:border-navy-800", bar: "bg-navy-700" },
];
const LEARNERS = [
  { name: "Chanthy", local: "ចាន់ធី", script: "late" },
  { name: "Sokha", local: "សុខា", script: "present" },
  { name: "Vanna", local: "វណ្ណា", script: "present" },
  { name: "Bopha", local: "បុប្ផា", script: "absent" },
  { name: "Rithy", local: "រិទ្ធី", script: "present" },
] as const;

export function WelcomeDemo() {
  const t = useT();
  const [marks, setMarks] = useState<(Mark | null)[]>(LEARNERS.map(() => null));
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout>;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const play = (i: number) => {
          if (touched.current || i >= LEARNERS.length) return;
          setMarks((m) => m.map((x, j) => (j === i ? LEARNERS[i].script : x)));
          timer = setTimeout(() => play(i + 1), 650);
        };
        if (still) setMarks(LEARNERS.map((l) => l.script));
        else timer = setTimeout(() => play(0), 500);
      },
      { threshold: 0.45 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(timer);
    };
  }, []);

  const n = (k: Mark) => marks.filter((m) => m === k).length;
  const marked = marks.filter(Boolean).length;
  const here = n("present") + n("late");
  const counted = here + n("absent");
  const child = marks[0];
  const childMark = MARKS.find((m) => m.key === child);

  return (
    <div ref={root} className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-12">
      <figure>
        <figcaption className="mb-3 text-ink-muted">
          <strong className="font-semibold text-ink">{t("welcome.demo.teacher")}</strong> {t("welcome.demo.teacherDoes")}
        </figcaption>
        <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-[0_18px_40px_-24px_rgb(18_39_70/0.45)]">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 bg-navy-900 px-4 py-3 text-white sm:px-5">
            <span className="font-semibold">{t("welcome.demo.class")}</span>
            <span className="text-sm tabular-nums text-white/80">{t("welcome.demo.marked", { n: marked, total: LEARNERS.length })}</span>
          </p>
          <ul className="divide-y divide-line">
            {LEARNERS.map((l, i) => (
              <li key={l.name} className="flex items-center gap-3 px-3 py-2.5 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{l.name}</span>
                  <span lang="km" className="block truncate text-sm text-ink-muted">
                    {l.local}
                  </span>
                </span>
                <span role="group" aria-label={t("welcome.demo.markFor", { name: l.name })} className="flex shrink-0 gap-1.5">
                  {MARKS.map(({ key, Icon, on, off }) => {
                    const active = marks[i] === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        aria-label={t(`welcome.demo.${key}`)}
                        title={t(`welcome.demo.${key}`)}
                        onClick={() => {
                          touched.current = true;
                          setMarks((m) => m.map((x, j) => (j === i ? key : x)));
                        }}
                        className={cx("flex h-11 w-11 items-center justify-center rounded-lg border-2 sm:w-auto sm:gap-1.5 sm:px-3", active ? on : cx("bg-card", off))}
                      >
                        <Icon key={String(active)} aria-hidden className={cx("h-5 w-5 shrink-0 sm:h-4 sm:w-4", active && "animate-pop")} />
                        <span aria-hidden className="hidden text-sm font-medium sm:inline">
                          {t(`welcome.demo.${key}`)}
                        </span>
                      </button>
                    );
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-3 text-sm text-ink-muted">{t("welcome.demo.try")}</p>
      </figure>

      <div className="flex flex-col gap-8 lg:justify-center lg:gap-12">
        <figure>
          <figcaption className="mb-3 text-ink-muted">
            <strong className="font-semibold text-ink">{t("welcome.demo.director")}</strong> {t("welcome.demo.directorSees")}
          </figcaption>
          <p className="text-4xl font-semibold tracking-tight tabular-nums text-heading">
            <span key={`${here}/${counted}`} className="inline-block animate-pop">
              {counted ? `${Math.round((here / counted) * 100)}%` : "—"}
            </span>
          </p>
          <p className="mt-1 text-sm text-ink-muted tabular-nums">{counted ? t("welcome.demo.here", { here, counted }) : t("welcome.demo.noMarks")}</p>
          <div aria-hidden className="mt-3 flex h-3 overflow-hidden rounded-full bg-surface-2">
            {MARKS.map(({ key, bar }) => (
              <span key={key} className={cx("h-full transition-[width] duration-500 ease-out", bar)} style={{ width: `${(n(key) / LEARNERS.length) * 100}%` }} />
            ))}
          </div>
        </figure>
        <figure>
          <figcaption className="mb-3 text-ink-muted">
            <strong className="font-semibold text-ink">{t("welcome.demo.parent")}</strong> {t("welcome.demo.parentSees")}
          </figcaption>
          <p key={child ?? "none"} className="flex animate-reveal items-center gap-3 text-lg font-medium text-heading">
            <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white", childMark?.bar ?? "bg-line")}>
              {childMark && <childMark.Icon aria-hidden className="h-5 w-5" />}
            </span>
            {t(child ? `welcome.demo.child.${child}` : "welcome.demo.child.none")}
          </p>
        </figure>
      </div>
    </div>
  );
}
