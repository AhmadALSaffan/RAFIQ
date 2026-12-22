/**
 * Hand-drawn people for empty screens and the first run (Open Peeps, CC0 art). Black line on a
 * calm block — never drawn by hand here. scripts/people.cjs draws them into assets/people; each
 * is fetched when it's first shown, so the first paint doesn't wait for them.
 */

import { useEffect, useState } from "react";

export type Scene = "chat" | "tasks" | "designs" | "schedule" | "models" | "work" | "search" | "welcome" | "connect" | "motion" | "settings" | "thinking";

const FILES = import.meta.glob<string>("../assets/people/*.svg", { query: "?raw", import: "default" });
const drawn = new Map<Scene, string>();

export function Illustration({ scene, size = 160, className = "" }: { scene: Scene; size?: number; className?: string }) {
  const [, arrived] = useState(0);
  const svg = drawn.get(scene);
  useEffect(() => {
    if (drawn.has(scene)) return;
    let alive = true;
    FILES[`../assets/people/${scene}.svg`]()
      .then((text) => {
        drawn.set(scene, text);
        if (alive) arrived((n) => n + 1);
      })
      .catch(() => undefined); // a drawing only
    return () => {
      alive = false;
    };
  }, [scene]);
  return (
    <div
      className={`people pointer-events-none select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}
