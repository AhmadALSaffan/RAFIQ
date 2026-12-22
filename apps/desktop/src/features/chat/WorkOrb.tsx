/**
 * One light that is always where the work is: it leaves the send button, waits beside the
 * status line while the model thinks, goes to the file being made, runs along the end of the
 * words as they're written, and stands by the question when the reply needs a yes.
 *
 * Everything it goes to is marked with `data-orb`; it's moved by hand, once a frame, on
 * transform and opacity only — React never draws it again, and once it has arrived and
 * nothing changes it stops asking for frames.
 */

import { useEffect, useRef, type RefObject } from "react";
import { centre, OrbLight, takeLaunch } from "../../components/Orb";
import { pageZoom } from "../../lib/pageZoom";
import type { LiveDraft } from "./liveDraft";

/** The orb's drawn size; everything else is this scaled. */
const FULL = 36;
const FLIGHT_S = 0.85;
/** Frames with nothing moving before it rests. */
const REST_AFTER = 30;

type Spot = { x: number; y: number; size: number; mood: string; kind: "ask" | "file" | "tip" | "status" };

/** The last piece of text inside an element, skipping buttons and drawings. */
function lastText(el: Node): Text | null {
  for (let n = el.lastChild; n; n = n.previousSibling) {
    if (n.nodeType === Node.TEXT_NODE) {
      if (n.textContent?.trim()) return n as Text;
    } else if (n instanceof HTMLElement && n.tagName !== "BUTTON" && n.getAttribute("aria-hidden") !== "true") {
      const found = lastText(n);
      if (found) return found;
    }
  }
  return null;
}

/** Just past the last word on the last line, on the side the writing is heading. */
function tipOf(el: Element, z: number): { x: number; y: number } | null {
  const node = lastText(el);
  if (!node?.parentElement) return null;
  const range = document.createRange();
  range.setStart(node, Math.max(0, node.length - 40));
  range.setEnd(node, node.length);
  const rects = range.getClientRects();
  const last = rects[rects.length - 1];
  if (!last) return null;
  let [left, right] = [last.left, last.right];
  for (const r of rects) {
    if (Math.abs(r.bottom - last.bottom) > 4) continue;
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
  }
  const rtl = getComputedStyle(node.parentElement).direction === "rtl";
  return { x: (rtl ? left : right) / z + (rtl ? -12 : 12), y: (last.top + last.height / 2) / z };
}

export function WorkOrb({
  on,
  owner,
  live,
  root,
  scroll,
}: {
  /** A reply is being made. */
  on: boolean;
  owner: string;
  live: LiveDraft;
  /** The chat on screen: the orb moves inside it. */
  root: RefObject<HTMLElement | null>;
  scroll: RefObject<HTMLElement | null>;
}) {
  const orb = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = orb.current;
    const pane = root.current;
    const view = scroll.current;
    if (!on || !el || !pane || !view) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const home = pane.getBoundingClientRect();
    let z = pageZoom();
    const from = takeLaunch(owner);
    let flight = from && !calm ? { x: from.x - home.left / z, y: from.y - home.top / z, k: 0 } : null;
    const at = { x: 0, y: 0, s: 0, placed: false };
    let frame = 0;
    let before = 0;
    let quiet = 0;
    let top = view.scrollTop;
    let was = { x: 0, y: 0 };
    let ended = false;

    el.style.transition = "none";
    el.style.opacity = "0";
    el.hidden = false;

    const find = (): Spot | null => {
      const ask = pane.querySelector('[data-orb="ask"]');
      if (ask) return { ...centre(ask), size: 21, mood: "wait", kind: "ask" };
      const file = pane.querySelector('[data-orb="file"]');
      if (file) return { ...centre(file), size: 20, mood: "busy", kind: "file" };
      const words = pane.querySelector('[data-orb="words"]');
      const tip = words && tipOf(words, z);
      if (tip) return { ...tip, size: 12, mood: "busy", kind: "tip" };
      const status = pane.querySelector('[data-orb="status"]');
      return status && { ...centre(status), size: 17, mood: "", kind: "status" };
    };

    const step = (now: number) => {
      const dt = Math.min(0.05, before ? (now - before) / 1000 : 0.016);
      before = now;
      z = pageZoom();
      const box = pane.getBoundingClientRect();
      const spot = find();
      if (!spot) {
        el.style.opacity = "0";
        frame = ++quiet > REST_AFTER ? 0 : requestAnimationFrame(step);
        return;
      }
      const tx = spot.x - box.left / z;
      const ty = spot.y - box.top / z;
      const inThread = spot.kind !== "ask";
      let fade = 1;
      if (flight) {
        flight.k = Math.min(1, flight.k + dt / FLIGHT_S);
        const k = flight.k;
        const e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2;
        const u = 1 - e;
        // Up out of the button, across a little below the line, then up into its place.
        const mid = ty + (flight.y - ty) * 0.3;
        at.x = (u ** 3 + 3 * u * u * e) * flight.x + (3 * u * e * e + e ** 3) * tx;
        at.y = u ** 3 * flight.y + (3 * u * u * e + 3 * u * e * e) * mid + e ** 3 * ty;
        at.s = e < 0.3 ? 14 + (e / 0.3) * 22 : e < 0.75 ? FULL : FULL - ((e - 0.75) / 0.25) * (FULL - spot.size);
        at.placed = true;
        fade = Math.min(1, e / 0.12);
        if (k >= 1) flight = null;
      } else if (calm || !at.placed) {
        [at.x, at.y, at.s, at.placed] = [tx, ty, spot.size, true];
      } else {
        // The page scrolled under it: it goes along, and only then heads for its place.
        if (inThread) at.y -= view.scrollTop - top;
        const far = Math.hypot(tx - at.x, ty - at.y);
        const tip = spot.kind === "tip";
        const rate = 1 - Math.exp(-dt * (tip ? 16 : 9));
        at.x += (tx - at.x) * rate;
        at.y += (ty - at.y) * rate;
        at.s += (spot.size + (tip ? 0 : Math.min(14, far * 0.09)) - at.s) * (1 - Math.exp(-dt * 11));
        // Hopping to the next line it dims, so the words stay the thing to look at.
        if (tip) fade = 1 - Math.min(0.85, Math.max(0, far - 24) / 140);
      }
      top = view.scrollTop;
      if (inThread && !flight) {
        const r = view.getBoundingClientRect();
        if (at.y > (r.bottom - box.top) / z - 4 || at.y < (r.top - box.top) / z + 4) fade = 0;
      }
      if (el.dataset.mood !== spot.mood) el.dataset.mood = spot.mood;
      el.style.opacity = fade.toFixed(2);
      el.style.transform = `translate(${(at.x - FULL / 2).toFixed(1)}px, ${(at.y - FULL / 2).toFixed(1)}px) scale(${(at.s / FULL).toFixed(3)})`;

      const still = !flight && Math.abs(tx - was.x) + Math.abs(ty - was.y) < 0.4 && Math.abs(tx - at.x) + Math.abs(ty - at.y) < 0.4;
      was = { x: tx, y: ty };
      quiet = still ? quiet + 1 : 0;
      frame = quiet > REST_AFTER ? 0 : requestAnimationFrame(step);
    };
    const wake = () => {
      quiet = 0;
      if (frame || ended) return;
      before = 0;
      frame = requestAnimationFrame(step);
    };
    wake();
    const offWords = live.subscribe(wake);
    const sizes = new ResizeObserver(wake);
    sizes.observe(pane);
    if (view.firstElementChild) sizes.observe(view.firstElementChild);
    view.addEventListener("scroll", wake, { passive: true });

    return () => {
      ended = true;
      cancelAnimationFrame(frame);
      offWords();
      sizes.disconnect();
      view.removeEventListener("scroll", wake);
      // Done: it goes out where it stands, and rests out of the page's way.
      el.style.transition = "opacity 0.3s ease-out";
      el.style.opacity = "0";
      window.setTimeout(() => {
        if (el.style.transition !== "none") el.hidden = true;
      }, 320);
    };
  }, [on, owner, live, root, scroll]);

  return (
    <span ref={orb} className="work-orb" aria-hidden hidden>
      <span className="orb" style={{ width: FULL, height: FULL }}>
        <OrbLight />
      </span>
    </span>
  );
}
