"use client";
// A class in the week view: a small block that opens a panel with everything about it.
import { useState, type ReactNode } from "react";
import { Sheet } from "@/components/sheet";

export function Peek({ label, className, block, children }: { label: string; className?: string; block: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)} className={className}>
        {block}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} label={label}>
        {children}
      </Sheet>
    </>
  );
}
