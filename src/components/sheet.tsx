"use client";
// A panel over the page. On phones it slides up from the bottom and follows the finger down to close;
// on larger screens it is a window in the middle. It is a native <dialog>, so the browser keeps the
// focus inside, closes it with Escape and makes the page behind it unreachable.
import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { usePresence } from "./use-presence";
import { cx } from "./ui";

const CLOSE_AFTER = 90; // pixels
const FLICK = 0.5; // pixels per millisecond

export function Sheet({ open, onClose, label, role, children, className }: { open: boolean; onClose: () => void; label: string; role?: "alertdialog"; children: ReactNode; className?: string }) {
  const { mounted, closing } = usePresence(open, 200); // --animate-sheet-out in motion.css
  const ref = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ y: number; at: number; by: number } | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!mounted || !d) return;
    const from = document.activeElement;
    if (!d.open) d.showModal();
    // The panel leaves the page without close(), so put the focus back where it came from.
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, [mounted]);
  if (!mounted) return null;

  const move = (e: PointerEvent) => {
    if (!drag.current || !ref.current) return;
    drag.current.by = Math.max(0, e.clientY - drag.current.y);
    ref.current.style.translate = `0 ${drag.current.by}px`;
  };
  const release = (e: PointerEvent) => {
    const g = drag.current;
    const d = ref.current;
    drag.current = null;
    if (!g || !d) return;
    d.style.transition = "";
    if (e.type !== "pointercancel" && (g.by > CLOSE_AFTER || (g.by > 20 && g.by / (e.timeStamp - g.at) > FLICK))) onClose();
    else d.style.translate = "";
  };

  return (
    <dialog
      ref={ref}
      role={role}
      aria-label={label}
      data-closing={closing || undefined}
      onCancel={(e) => {
        // Escape: leave with the same movement.
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // Only the area around the panel is the dialog itself; everything inside is a child.
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx("sheet no-print whitespace-normal bg-card text-left text-base font-normal text-ink", className)}
    >
      <div className="flex max-h-[inherit] flex-col">
        <div
          aria-hidden
          onPointerDown={(e) => {
            drag.current = { y: e.clientY, at: e.timeStamp, by: 0 };
            e.currentTarget.setPointerCapture(e.pointerId);
            if (ref.current) ref.current.style.transition = "none";
          }}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
          className="flex h-8 shrink-0 cursor-grab touch-none items-center justify-center sm:hidden"
        >
          <span className="h-1.5 w-11 rounded-full bg-line" />
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))] sm:p-6">{children}</div>
      </div>
    </dialog>
  );
}
