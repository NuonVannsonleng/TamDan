"use client";
// What a person sees between pressing a link and the new page: a thin line at the top if it takes more
// than a moment. It also notes the direction, so on phones a page one level deeper comes from the right
// and the way back comes from the left (motion.css, data-nav).
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const depth = (path: string) => path.split("/").filter(Boolean).length;
const direct = (d: "in" | "out" | "side") => (document.documentElement.dataset.nav = d);

export function NavMotion() {
  const here = `${usePathname()}?${useSearchParams()}`;
  const [going, setGoing] = useState(false);

  useEffect(() => setGoing(false), [here]);
  useEffect(() => {
    if (!going) return;
    const give = setTimeout(() => setGoing(false), 12_000); // the page never came, for example without a connection
    return () => clearTimeout(give);
  }, [going]);
  useEffect(() => {
    const press = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      if (!a?.href || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target || a.hasAttribute("download") || a.hasAttribute("data-opens")) return;
      const to = new URL(a.href);
      if (to.origin !== location.origin || to.pathname.startsWith("/api/") || to.pathname + to.search === location.pathname + location.search) return;
      const [from, next] = [depth(location.pathname), depth(to.pathname)];
      direct(to.pathname === location.pathname ? "side" : next > from ? "in" : next < from && location.pathname.startsWith(to.pathname) ? "out" : "side");
      setGoing(true);
    };
    const back = () => direct("out");
    document.addEventListener("click", press);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("click", press);
      window.removeEventListener("popstate", back);
    };
  }, []);
  return going ? <div aria-hidden className="nav-line no-print" /> : null;
}
