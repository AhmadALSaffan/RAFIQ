/**
 * A small menu that opens beside the button it belongs to. It's drawn over the page (not
 * inside the box it opens from), so a narrow panel never cuts it, and it opens upward or
 * downward, whichever has the room.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useIsPresent } from "motion/react";
import { pageZoom } from "../lib/pageZoom";
import { useMenuMove } from "./MenuPanel";

const GAP = 6;
const EDGE = 8;

export function Popover({
  anchor,
  width,
  maxHeight = 420,
  onClose,
  onKeyDown,
  role,
  label,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  width: number;
  maxHeight?: number;
  onClose: () => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  role?: string;
  label?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const move = useMenuMove();
  const here = useIsPresent();
  const [up, setUp] = useState(false);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const put = () => {
      const from = anchor.current;
      if (!from) return;
      const z = pageZoom();
      const r = from.getBoundingClientRect();
      const [vw, vh] = [window.innerWidth / z, window.innerHeight / z];
      const [top, bottom] = [r.top / z, r.bottom / z];
      const w = Math.min(width, vw - EDGE * 2);
      const rtl = document.documentElement.dir === "rtl";
      const start = rtl ? r.right / z - w : r.left / z;
      const above = top - GAP - EDGE;
      const below = vh - bottom - GAP - EDGE;
      const up = above > below;
      setUp(up);
      setPlace({
        width: w,
        left: Math.min(Math.max(EDGE, start), vw - w - EDGE),
        ...(up ? { bottom: vh - top + GAP } : { top: bottom + GAP }),
        // It grows out of the button itself, wherever the menu had to be put.
        ["--menu-x" as string]: `${Math.round((r.left + r.width / 2) / z - Math.min(Math.max(EDGE, start), vw - w - EDGE))}px`,
        maxHeight: Math.min(maxHeight, up ? above : below),
      });
    };
    put();
    window.addEventListener("resize", put);
    return () => window.removeEventListener("resize", put);
  }, [anchor, width, maxHeight]);

  useEffect(() => {
    if (!here) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!panel.current?.contains(at) && !anchor.current?.contains(at)) close.current();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [anchor, here]);

  return createPortal(
    // The keys belong to the list inside, which holds the focus.
    <div
      ref={panel}
      className={`menu-box ${move}`}
      data-up={up || undefined}
      role={role}
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ zIndex: "var(--z-index-tooltip)" as unknown as number, ...(place ?? { visibility: "hidden", width }) }}
    >
      {children}
    </div>,
    document.body,
  );
}
