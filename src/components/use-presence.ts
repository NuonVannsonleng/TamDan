"use client";
import { useEffect, useState } from "react";

/**
 * Keeps something on the page while it leaves. `ms` must match its closing animation (motion.css).
 * While `closing`, mark it `inert` so it can't be clicked or focused any more.
 */
export function usePresence(open: boolean, ms: number): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const wait = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
    const id = setTimeout(() => setMounted(false), wait);
    return () => clearTimeout(id);
  }, [open, mounted, ms]);
  return { mounted: open || mounted, closing: mounted && !open };
}
