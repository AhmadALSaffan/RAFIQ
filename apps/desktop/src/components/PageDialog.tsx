/** A box over the page for a thing on the side: templates, a new issue. Escape or a press
 *  outside closes it, and the focus goes back to where it was. */

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { easeOutExpo } from "../lib/motion";
import { t } from "../i18n";
import { XIcon } from "./Icons";

interface DialogProps {
  onClose: () => void;
  title: string;
  /** After the title: how far along, a small choice. */
  beside?: ReactNode;
  /** Its own width; 760px without it. */
  width?: number;
  /** What's inside scrolls and spaces itself. */
  flush?: boolean;
  /** As tall as the window lets it: for what fills it. */
  tall?: boolean;
  children: ReactNode;
}

export function PageDialog({ open, ...rest }: DialogProps & { open: boolean }) {
  return createPortal(<AnimatePresence>{open && <Sheet {...rest} />}</AnimatePresence>, document.body);
}

function Sheet({ onClose, title, beside, width, flush = false, tall = false, children }: DialogProps) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) return close.current();
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href], [tabindex='0']")].filter((el) => !el.matches(":disabled") && el.offsetParent);
      const [first, last] = [all[0], all[all.length - 1]];
      if (!box.current.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first || document.activeElement === box.current : document.activeElement === last)) {
        // A menu opened from here is drawn over the page, and keeps its own keys.
        if ((document.activeElement as HTMLElement | null)?.closest(".menu-box")) return;
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <motion.div
      className="fixed inset-0 grid place-items-center p-6"
      style={{ zIndex: "var(--z-index-modal)" as unknown as number, background: "rgb(0 0 0 / 0.45)" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.13 } }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        initial={{ opacity: 0, y: 14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.3, ease: easeOutExpo } }}
        className="page-dialog"
        style={{ maxWidth: width, height: tall ? "84vh" : undefined }}
      >
        <div className="flex items-center gap-3 px-5 pb-2 pt-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <div className="me-auto flex items-center gap-2">{beside}</div>
          <button type="button" className="tap" onClick={onClose} aria-label={t("إغلاق")} title={t("إغلاق")}>
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        {flush ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>}
      </motion.div>
    </motion.div>
  );
}
