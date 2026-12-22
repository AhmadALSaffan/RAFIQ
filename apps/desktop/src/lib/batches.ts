import { useEffect, useRef, useState, type RefObject } from "react";

/** The box that scrolls around `el`, or null for the window. */
function scrollerOf(el: Element): Element | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return null;
}

/**
 * How many rows of a long list to draw: the first `size`, and as many again each time `end`
 * (an empty element after the last row) comes near the screen. Hundreds of rows then cost
 * what the ones in sight do. A change of `key` (another filter) starts over.
 */
export function useBatches<E extends HTMLElement = HTMLDivElement>(total: number, { size = 40, key }: { size?: number; key?: unknown } = {}): { limit: number; end: RefObject<E | null>; reach: (index: number) => void } {
  const [state, setState] = useState({ limit: size, key });
  if (state.key !== key) setState({ limit: size, key });
  const end = useRef<E>(null);
  const { limit } = state;
  const more = total > limit;
  useEffect(() => {
    const el = end.current;
    if (!more || !el) return;
    const add = () => setState((s) => ({ ...s, limit: s.limit + size }));
    if (typeof IntersectionObserver === "undefined") return add();
    const observer = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && add(), { root: scrollerOf(el), rootMargin: "600px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [more, limit, size]);
  /** Draws far enough to include row `index` (the arrow keys walked to it). */
  const reach = (index: number) => setState((s) => (index < s.limit ? s : { ...s, limit: index + size }));
  return { limit, end, reach };
}
