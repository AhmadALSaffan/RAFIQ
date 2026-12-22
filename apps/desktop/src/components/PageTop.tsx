/** The head of a page: its name, where things stand in a few words, and someone standing
 *  behind the box that comes right under it. */

import type { ReactNode } from "react";
import type { Scene } from "./Illustration";
import { PageScene } from "./PageScene";

export function PageTop({ title, line, person, writing, cheer, children }: { title: string; line: ReactNode; person: Scene; writing?: boolean; cheer?: number; /** Tabs, or what there is to do here. */ children?: ReactNode }) {
  return (
    <div className="home-top" data-plain={!children || undefined}>
      <PageScene person={person} writing={writing} cheer={cheer} />
      <h1 className="home-title">
        {title}
        <br />
        <span style={{ color: "var(--color-ink-muted)" }}>{line}</span>
      </h1>
      {children}
    </div>
  );
}
