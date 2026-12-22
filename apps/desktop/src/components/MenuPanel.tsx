/**
 * How every menu in the app moves: it grows out of its button, its rows come in one after the
 * other, one highlight slides between them, and it leaves faster than it came. The moves are
 * CSS (styles/family.css); this only says which of them is on.
 *
 * Put it inside `<AnimatePresence>`, or it opens with its move and closes without one.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { usePresence } from "motion/react";

/** As long as `menu-out` in family.css. */
const LEAVE_MS = 130;
/** When the last row is in. After it, rows that a search brings in don't wait their turn. */
const SETTLED_MS = 540;

/** The class a menu wears now: coming in, settled, or on its way out. */
export function useMenuMove(): string {
  const [present, remove] = usePresence();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSettled(true), SETTLED_MS);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (present) return;
    const id = setTimeout(() => remove?.(), LEAVE_MS);
    return () => clearTimeout(id);
  }, [present, remove]);
  return present ? (settled ? "" : "menu-in") : "menu-out";
}

/** Moves the highlight of a `.glide` list to one of its rows (null hides it). */
export function glideTo(list: HTMLElement | null, row: HTMLElement | null | undefined): void {
  if (!list) return;
  if (!row) {
    delete list.dataset.glide;
    return;
  }
  let [top, left] = [0, 0];
  for (let at: HTMLElement | null = row; at && at !== list; at = at.offsetParent as HTMLElement | null) {
    top += at.offsetTop;
    left += at.offsetLeft;
  }
  // Where it first shows up it's simply there; it slides from then on.
  if (!list.dataset.glide) {
    list.dataset.glide = "still";
    requestAnimationFrame(() => list.dataset.glide && (list.dataset.glide = "on"));
  }
  list.style.setProperty("--glide-y", `${top}px`);
  list.style.setProperty("--glide-h", `${row.offsetHeight}px`);
  list.style.setProperty("--glide-x", `${left}px`);
  list.style.setProperty("--glide-w", `${row.offsetWidth}px`);
}

/** For a menu whose rows are plain buttons: the highlight follows the mouse and the focus. */
export function useGlide<T extends HTMLElement>() {
  const list = useRef<T>(null);
  const follow = useCallback((e: React.SyntheticEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".menu-row");
    if (row && !row.matches(":disabled")) glideTo(list.current, row);
  }, []);
  const leave = useCallback(() => {
    const at = document.activeElement;
    glideTo(list.current, at instanceof HTMLElement && list.current?.contains(at) ? at.closest<HTMLElement>(".menu-row") : null);
  }, []);
  return { list, props: { onPointerOver: follow, onFocus: follow, onPointerLeave: leave } };
}

/** A menu that hangs from its button, inside the same box (`Popover` is the one drawn over the page). */
export function MenuPanel({
  className = "",
  up = false,
  style,
  children,
  ref,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "style"> & {
  /** It opens over its button instead of under it. */
  up?: boolean;
  style?: CSSProperties;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const move = useMenuMove();
  return (
    <div ref={ref} className={`menu-box ${move} ${className}`} data-up={up || undefined} style={{ position: "absolute", zIndex: "var(--z-index-dropdown)" as unknown as number, ...style }} {...rest}>
      {children}
    </div>
  );
}
