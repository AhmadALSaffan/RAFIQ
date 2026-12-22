/** A few first things to try, where a list would stand once there's something in it. */

import type { ComponentType, CSSProperties } from "react";
import { Illustration } from "./Illustration";

export function Ideas({ ideas, Icon, onPick }: { ideas: string[]; Icon: ComponentType<{ className?: string; style?: CSSProperties }>; onPick: (index: number) => void }) {
  return (
    <div className="flex items-end gap-4">
      <ul className="-mx-3 flex-1">
        {ideas.map((idea, i) => (
          <li key={idea}>
            <button type="button" className="home-idea" style={{ ["--i" as string]: i }} onClick={() => onPick(i)}>
              <Icon className="h-[17px] w-[17px] shrink-0" style={{ color: "var(--color-ink-muted)" }} />
              {idea}
            </button>
          </li>
        ))}
      </ul>
      <Illustration scene="search" size={150} className="hidden shrink-0 sm:block" />
    </div>
  );
}
