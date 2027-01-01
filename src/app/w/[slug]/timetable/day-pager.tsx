"use client";
// The days of a week side by side. The browser itself does the swiping (scroll snapping), so it
// follows the finger; the strip and the address follow the day in view.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { WeekStrip, type StripDay } from "@/components/week-strip";
import { cx } from "@/components/ui";

export function DayPager({ days, start, panels, ...strip }: { days: StripDay[]; start: string; panels: ReactNode[] } & Pick<ComponentProps<typeof WeekStrip>, "today" | "label" | "prev" | "next">) {
  const first = Math.max(0, days.findIndex((d) => d.date === start));
  const [index, setIndex] = useState(first);
  const at = useRef(first);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Open on the chosen day, and stay on it when the screen turns.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.dataset.placed = "";
    const place = () => el.scrollTo({ left: at.current * el.clientWidth, behavior: "instant" });
    place();
    const size = new ResizeObserver(place);
    size.observe(el);
    return () => size.disconnect();
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const follow = () => {
    const el = box.current;
    if (!el?.clientWidth) return;
    const i = Math.min(days.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)));
    if (i !== at.current) {
      at.current = i;
      setIndex(i);
    }
    // The address changes once the finger is gone, so going back or reloading keeps the day.
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (location.pathname + location.search !== days[at.current]!.href) history.replaceState(null, "", days[at.current]!.href);
    }, 250);
  };
  const pick = (i: number) => {
    const el = box.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };

  return (
    <>
      <WeekStrip {...strip} days={days} selected={days[index]!.date} onPick={pick} />
      <h2 aria-live="polite" className="mb-2 mt-4 text-lg font-semibold text-heading">
        {days[index]!.full}
      </h2>
      <div ref={box} onScroll={follow} className="day-pager -mx-3 flex snap-x snap-mandatory items-start overflow-x-auto overscroll-x-contain sm:-mx-6">
        {panels.map((p, i) => (
          <div key={days[i]!.date} inert={i !== index} className={cx("w-full shrink-0 snap-center snap-always px-3 pb-2 sm:px-6", i === first && "day-start")}>
            {p}
          </div>
        ))}
      </div>
    </>
  );
}
