"use client";
// Short messages that something worked. They float above the page, so they are seen wherever the
// person is, and stay when the page changes. Problems never go here: they stay next to the form.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, X } from "lucide-react";
import { useT } from "./i18n";
import { cx } from "./ui";

interface Toast {
  id: number;
  text: string;
  closing?: boolean;
}
const LEAVE_MS = 180; // --animate-toast-out in motion.css
const ToastCtx = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const show = useCallback((text: string) => {
    // The same message twice in a row is shown once, fresh.
    setList((l) => [...l.filter((x) => x.text !== text), { id: next.current++, text }].slice(-3));
  }, []);
  const close = useCallback((id: number) => {
    setList((l) => l.map((x) => (x.id === id ? { ...x, closing: true } : x)));
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), LEAVE_MS);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {/* On phones at the top: the bottom belongs to the menu and to the buttons of a register. */}
      <div role="status" aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 top-[calc(0.75rem_+_env(safe-area-inset-top))] z-[60] flex flex-col items-center gap-2 px-3 lg:bottom-6 lg:top-auto">
        {list.map((x) => (
          <Item key={x.id} toast={x} onClose={close} />
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

function Item({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  const t = useT();
  const [held, setHeld] = useState(false); // stays while someone reads or points at it
  const { id, text, closing } = toast;
  useEffect(() => {
    if (held || closing) return;
    const timer = setTimeout(() => onClose(id), 3500 + text.length * 50);
    return () => clearTimeout(timer);
  }, [held, closing, id, text, onClose]);
  return (
    <div
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={cx("pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl bg-navy-900 py-1.5 pl-4 pr-1.5 text-sm text-white shadow-xl dark:bg-navy-800", closing ? "animate-toast-out" : "animate-toast")}
    >
      <CheckCircle2 aria-hidden className="h-5 w-5 shrink-0 animate-pop text-brand-400" />
      <span className="min-w-0 flex-1 break-words py-1.5">{text}</span>
      <button type="button" onClick={() => onClose(id)} aria-label={t("common.close")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white">
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}
