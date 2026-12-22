/**
 * Auto-growing text boxes. Every multi-line input in the app grows a whole line at a time
 * (never half a line) from `minRows` to `maxRows`, then scrolls — with the caret's line kept
 * in view. The height is worked out from the box's own computed line height and padding, so
 * Arabic, Latin and mixed text all land on whole lines.
 */

import { useLayoutEffect, type RefObject } from "react";

export type GrowRows = { minRows?: number; maxRows?: number };

function px(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

/** One line's height in px, even when the box says `line-height: normal`. */
export function lineHeightOf(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh) && lh > 0) return lh;
  return px(cs.fontSize) * 1.5;
}

/** Sizes `el` to its text: whole lines between minRows and maxRows. Returns true if it now scrolls. */
export function fitToContent(el: HTMLTextAreaElement, { minRows = 1, maxRows = 10 }: GrowRows = {}): boolean {
  const cs = getComputedStyle(el);
  const line = lineHeightOf(el);
  const padY = px(cs.paddingTop) + px(cs.paddingBottom);
  const borderY = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const borderBox = cs.boxSizing === "border-box";
  const extra = padY + (borderBox ? borderY : 0) - (borderBox ? 0 : padY);
  const min = line * minRows + extra;
  const max = line * Math.max(minRows, maxRows) + extra;

  // Measuring needs the box collapsed, which clamps the scroll position: keep it.
  const top = el.scrollTop;
  el.style.height = "0px";
  // scrollHeight counts padding but not borders.
  const content = el.scrollHeight + (borderBox ? borderY : -padY);
  const scrolls = content > max + 1;
  // Round up to the line, so a box that doesn't scroll never shows a sliver of a line.
  const h = scrolls ? max : Math.max(min, content);
  el.style.height = `${Math.ceil(h)}px`;
  el.style.overflowY = scrolls ? "auto" : "hidden";
  el.scrollTop = top;
  if (scrolls) keepCaretInView(el, line);
  return scrolls;
}

/**
 * When typing at the end of a long text, the caret's line must stay on screen. The browser
 * scrolls the caret into view while typing, but re-sizing the box can undo that: if the
 * caret is at the end, pin the box to the bottom.
 */
export function keepCaretInView(el: HTMLTextAreaElement, line = lineHeightOf(el)) {
  if (document.activeElement !== el) return;
  const end = el.selectionEnd ?? 0;
  if (end >= el.value.length) {
    el.scrollTop = el.scrollHeight;
    return;
  }
  // Elsewhere in the text: a rough line estimate is enough to avoid leaving it off screen.
  const before = el.value.slice(0, end).split("\n").length - 1;
  const y = before * line;
  if (y < el.scrollTop) el.scrollTop = y;
}

/**
 * Keeps a textarea fitted to its text: on every value change, on typing (uncontrolled boxes)
 * and whenever its width changes (a panel resized, the window narrowed), because a narrower
 * box wraps into more lines.
 */
export function useAutoGrow(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: unknown,
  rows: GrowRows = {},
  onFit?: (scrolls: boolean) => void,
) {
  const { minRows = 1, maxRows = 10 } = rows;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scrolls = fitToContent(el, { minRows, maxRows });
    onFit?.(scrolls);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, value, minRows, maxRows]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.offsetWidth;
    // (not `onFit?.(fitToContent(…))`: without an onFit that would skip the fitting too)
    const refit = () => {
      const scrolls = fitToContent(el, { minRows, maxRows });
      onFit?.(scrolls);
    };
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      refit();
    });
    ro.observe(el);
    el.addEventListener("input", refit);
    // Web fonts arriving late change the text's width, and so its line count.
    void document.fonts?.ready.then(refit);
    return () => {
      ro.disconnect();
      el.removeEventListener("input", refit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, minRows, maxRows]);
}
