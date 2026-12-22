/**
 * The reply being written, kept outside React state. Words arrive dozens of times a second;
 * only the block that shows them listens to every change (once a frame), while the page
 * around it hears only when a step starts or ends.
 */

import { useSyncExternalStore } from "react";
import type { ChatPart } from "../../lib/types";
import type { Draft } from "./draft";

const NO_STEPS: ChatPart[] = [];

export class LiveDraft {
  private value: Draft | null = null;
  private stepsNow: ChatPart[] = NO_STEPS;
  private listeners = new Set<() => void>();
  private stepListeners = new Set<() => void>();
  private scheduled = false;
  /** When the question went out (ms): the reply's clock. */
  startedAt = Date.now();

  get = (): Draft | null => this.value;
  /** The parts that aren't words; the same array until one of them changes. */
  steps = (): ChatPart[] => this.stepsNow;
  active = (): boolean => this.value !== null;

  set(next: Draft | null): void {
    const was = this.value;
    if (next === was) return;
    this.value = next;
    const steps = next ? next.parts.filter((p) => p.kind !== "text") : NO_STEPS;
    const changed = steps.length !== this.stepsNow.length || steps.some((p, i) => p !== this.stepsNow[i]);
    if (changed) this.stepsNow = steps.length ? steps : NO_STEPS;
    if (changed || (was === null) !== (next === null)) {
      this.stepListeners.forEach((l) => l());
      this.flush();
    } else this.schedule();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    const run = () => {
      if (this.scheduled) this.flush();
    };
    // A hidden window gets no frames.
    if (typeof document === "undefined" || document.hidden) setTimeout(run, 100);
    else requestAnimationFrame(run);
  }

  private flush(): void {
    this.scheduled = false;
    this.listeners.forEach((l) => l());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  subscribeSteps = (listener: () => void): (() => void) => {
    this.stepListeners.add(listener);
    return () => this.stepListeners.delete(listener);
  };
}

/** The whole reply, every frame it grows. Only for what shows its words. */
export function useLiveDraft(live: LiveDraft): Draft | null {
  return useSyncExternalStore(live.subscribe, live.get);
}

export function useLiveSteps(live: LiveDraft): ChatPart[] {
  return useSyncExternalStore(live.subscribeSteps, live.steps);
}

export function useLiveActive(live: LiveDraft): boolean {
  return useSyncExternalStore(live.subscribeSteps, live.active);
}
