/** What the reply is waiting for the user to allow, docked over the box they write in: it's
 *  in the same place however long the chat is, and the keyboard answers it. */

import { useEffect, useRef, useState } from "react";
import { AskBody } from "../../components/steps";
import { needsHold, type PermissionAnswer } from "../../lib/permissions";
import { useLiveSteps } from "./liveDraft";
import type { ChatSession } from "./session";
import type { PermissionPart } from "./work";

/** Keys pressed this soon after it opened were meant for something else. */
const SETTLE_MS = 600;

export function AskDock({ session, folder, onResolve }: { session: ChatSession; folder: string | null; onResolve: (id: string, answer: PermissionAnswer, tool?: string) => Promise<boolean> }) {
  const steps = useLiveSteps(session.live);
  const pending = steps.find((p): p is PermissionPart => p.kind === "permission" && p.resolution === "pending") ?? null;
  // What closed stays drawn while it slides away.
  const [shown, setShown] = useState<PermissionPart | null>(null);
  if (pending && pending !== shown) setShown(pending);
  const [busy, setBusy] = useState<string | null>(null);
  const [always, setAlways] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const id = pending?.id;

  const answer = (what: PermissionAnswer) => {
    if (!pending || busy === pending.id) return;
    setBusy(pending.id);
    void onResolve(pending.id, what, pending.call.tool).then((taken) => {
      if (!taken) setBusy(null);
    });
  };
  const latest = useRef({ answer, pending, always });
  latest.current = { answer, pending, always };

  // Enter allows and Escape refuses, but only from this box and while nothing is written in
  // it: never from another page part, and never something that can't be undone.
  useEffect(() => {
    if (!id) return;
    const box = root.current?.closest(".msg-box");
    const text = box?.querySelector("textarea");
    if (document.activeElement === document.body) text?.focus({ preventScroll: true });
    const opened = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== "Escape") || e.repeat || e.isComposing || e.defaultPrevented) return;
      if (e.target !== text || text?.value.trim()) return;
      const { answer: say, pending: asked, always: tool } = latest.current;
      if (!asked) return;
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - opened < SETTLE_MS) return;
      if (e.key === "Escape") say("denied");
      else if (!needsHold(asked.call.tool, asked.call.args)) say(tool === asked.id ? "always" : "approved");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [id]);

  return (
    <div ref={root} className="slide" data-open={Boolean(pending)} onTransitionEnd={() => !pending && setShown(null)}>
      <div>
        {shown && (
          <div className="border-b p-[13px] pb-3" style={{ borderColor: "var(--color-border)" }} role="group" aria-label={shown.call.tool} inert={!pending || undefined}>
            <AskBody
              key={shown.id}
              call={shown.call}
              folder={folder}
              busy={busy === shown.id}
              always={always === shown.id}
              onAlways={(on) => {
                setAlways(on ? shown.id : null);
                // Back to the box, so Enter still answers.
                root.current?.closest(".msg-box")?.querySelector("textarea")?.focus({ preventScroll: true });
              }}
              onAnswer={answer}
              orb={Boolean(pending)}
              keys
            />
          </div>
        )}
      </div>
    </div>
  );
}
