import { pageZoom } from "../lib/pageZoom";
import { t } from "../i18n";

/** The orb's layers on their own (styles in index.css, `.orb`): decoration, with nothing said. */
export function OrbLight() {
  return (
    <>
      <span className="orb-glow" aria-hidden />
      <span className="orb-core" aria-hidden />
      <span className="orb-swirl" aria-hidden />
      <span className="orb-swirl-2" aria-hidden />
      <span className="orb-shine" aria-hidden />
      <span className="orb-rim" aria-hidden />
    </>
  );
}

/** Rafiq at work: a small glowing orb in the accent. */
export function Orb({ size = 28, label = t("رفيق عم يشتغل…"), className = "" }: { size?: number; label?: string; className?: string }) {
  return (
    <span className={`orb ${className}`} style={{ width: size, height: size }} role="status" aria-label={label} title={label}>
      <OrbLight />
    </span>
  );
}

// Where the next working orb leaves from (the send button that was just pressed), and the
// chat it was pressed in: with several chats side by side, only that one's orb flies.
/** For a message sent from a page that opens the chat: whichever chat that turns out to be. */
export const ANY_CHAT = "*";
let launch: { x: number; y: number; at: number; owner: string } | null = null;

/** The middle of an element, in the page's own units. */
export function centre(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const z = pageZoom();
  return { x: (r.left + r.width / 2) / z, y: (r.top + r.height / 2) / z };
}

/** The send button was pressed: `owner`'s next working orb rises out of it. */
export function launchOrb(from: Element | null, owner: string): void {
  if (!from) return;
  launch = { ...centre(from), at: Date.now(), owner };
}

/** Where `owner`'s orb leaves from, if a message was sent just now. Taken once. */
export function takeLaunch(owner: string): { x: number; y: number } | null {
  const from = launch;
  if (!from || (from.owner !== owner && from.owner !== ANY_CHAT)) return null;
  launch = null;
  return Date.now() - from.at > 4000 ? null : from;
}
