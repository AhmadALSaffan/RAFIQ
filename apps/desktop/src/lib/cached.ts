/**
 * Lists the whole app reads (models, chats, tasks, designs…), kept in memory between pages.
 * A page shows what's already here at once and asks the agent again behind it; when the
 * answer is the same as before nothing re-renders. Two pages asking at the same moment share
 * one request.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { quietly } from "./api";

export interface CellState<T> {
  data: T | undefined;
  /** Nothing to show yet and the answer hasn't come. */
  loading: boolean;
  error: Error | null;
}

export interface Cell<T> {
  get(): CellState<T>;
  subscribe(listener: () => void): () => void;
  /** Changes what's shown without asking the agent (a rename, a new item). */
  set(next: T | ((current: T | undefined) => T)): void;
  /** Asks the agent. `maxAge` skips it when the answer in hand is younger than that (ms);
   *  `anew` doesn't settle for a request already on its way (something changed since). */
  refresh(options?: { maxAge?: number; anew?: boolean }): Promise<T>;
}

/** Same content, so the same reference can be kept. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.hasOwn(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** `next`, reusing every item of `before` that didn't change — so memoised rows stay put. */
export function reuse<T>(before: T | undefined, next: T): T {
  if (before === undefined) return next;
  if (Array.isArray(before) && Array.isArray(next)) {
    const keyOf = (x: unknown) => (x && typeof x === "object" && "id" in x ? (x as { id: unknown }).id : undefined);
    const known = new Map(before.map((x) => [keyOf(x), x]));
    const merged = next.map((x) => {
      const old = keyOf(x) === undefined ? undefined : known.get(keyOf(x));
      return old !== undefined && same(old, x) ? old : x;
    });
    return merged.length === before.length && merged.every((x, i) => Object.is(x, before[i])) ? before : (merged as T);
  }
  return same(before, next) ? before : next;
}

export function cell<T>(load: () => Promise<T>): Cell<T> {
  let state: CellState<T> = { data: undefined, loading: true, error: null };
  let at = 0;
  let pending: Promise<T> | null = null;
  // Bumped by set(): an answer asked for before a local change is older than it.
  let version = 0;
  const listeners = new Set<() => void>();
  const put = (next: CellState<T>) => {
    if (next.data === state.data && next.loading === state.loading && next.error === state.error) return;
    state = next;
    listeners.forEach((l) => l());
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      version += 1;
      const data = typeof next === "function" ? (next as (c: T | undefined) => T)(state.data) : next;
      put({ data, loading: false, error: null });
    },
    refresh({ maxAge = 0, anew = false } = {}) {
      if (state.data !== undefined && maxAge > 0 && Date.now() - at < maxAge) return Promise.resolve(state.data);
      if (pending) {
        if (anew) version += 1;
        return pending;
      }
      // With something on screen already, the wait isn't the user's: no progress bar.
      const ask = async (): Promise<T> => {
        for (let tries = 0; ; tries++) {
          const asked = version;
          const fresh = await (state.data === undefined ? load() : quietly(load));
          // Changed here while the answer was on its way: that answer is out of date.
          if (asked !== version && tries < 3) continue;
          at = Date.now();
          put({ data: reuse(state.data, fresh), loading: false, error: null });
          return state.data ?? fresh;
        }
      };
      pending = ask()
        .catch((e: unknown) => {
          const error = e instanceof Error ? e : new Error(String(e));
          put({ ...state, loading: false, error });
          throw error;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

/** The list now, asked for again each time a page that shows it opens. */
export function useCell<T>(source: Cell<T>, { maxAge = 1500, enabled = true }: { maxAge?: number; enabled?: boolean } = {}): CellState<T> & { refresh: () => Promise<void> } {
  const state = useSyncExternalStore(source.subscribe, source.get);
  useEffect(() => {
    if (enabled) source.refresh({ maxAge }).catch(() => undefined);
  }, [source, maxAge, enabled]);
  const refresh = useCallback(async () => {
    await source.refresh({ anew: true }).catch(() => undefined);
  }, [source]);
  return { ...state, refresh };
}
