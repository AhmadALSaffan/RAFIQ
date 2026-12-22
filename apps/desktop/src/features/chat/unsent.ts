/**
 * What's typed and not sent, one per chat ("new" for a chat that doesn't exist yet), so
 * opening another chat or page never loses it. Kept on this computer across restarts.
 */

import { useSyncExternalStore } from "react";

const KEY = "rafiq-chat-drafts";
/** Enough for every chat someone leaves half-written; the oldest goes first. */
const MOST = 60;

let drafts: Map<string, string> | null = null;
let timer: number | undefined;
const listeners = new Set<() => void>();

function all(): Map<string, string> {
  if (drafts) return drafts;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    drafts = new Map(Array.isArray(saved) ? saved.filter((x): x is [string, string] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "string") : []);
  } catch {
    drafts = new Map();
  }
  return drafts;
}

function save(): void {
  window.clearTimeout(timer);
  timer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify([...all()].slice(-MOST)));
  } catch {
    // private mode: it lasts as long as the window
  }
}

export const readUnsent = (key: string): string => all().get(key) ?? "";

export function writeUnsent(key: string, text: string): void {
  if (readUnsent(key) === text) return;
  all().delete(key);
  if (text) all().set(key, text);
  window.clearTimeout(timer);
  timer = window.setTimeout(save, 300);
  listeners.forEach((l) => l());
}

/** The words in a box, kept in step with anything that adds to them. */
export function useUnsent(key: string): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => readUnsent(key),
  );
}

/** Adds words under whatever is already waiting there. */
export function addUnsent(key: string, text: string): void {
  if (!text.trim()) return;
  const now = readUnsent(key);
  writeUnsent(key, now.trim() ? `${now.replace(/\s+$/, "")}\n${text}` : text);
}

/** A new chat got its id: what was typed meanwhile goes with it. */
export function moveUnsent(from: string, to: string): void {
  const text = readUnsent(from);
  writeUnsent(from, "");
  addUnsent(to, text);
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => timer !== undefined && save());
