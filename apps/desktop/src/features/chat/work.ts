/**
 * How a reply is laid out: the steps the model took between two pieces of its answer are one
 * line ("done in 12 s, 4 steps") that opens to show them; files it made are cards; everything
 * else stands on its own. Pure, so it's tested on its own.
 */

import type { ChatPart } from "../../lib/types";
import type { Making } from "./draft";

export type ToolPart = Extract<ChatPart, { kind: "tool" }>;
export type PermissionPart = Extract<ChatPart, { kind: "permission" }>;
export type WorkStep = ToolPart | PermissionPart;
export type TaskRef = { task_id: string; title: string };

export type Block =
  | { kind: "work"; key: string; steps: WorkStep[]; /** The first one carries the thinking. */ first: boolean; last: boolean }
  | { kind: "file"; key: string; part: ToolPart | null; making: Making | null }
  | { kind: "tasks"; key: string; tasks: TaskRef[] }
  | { kind: "part"; key: string; part: Exclude<ChatPart, { kind: "task" | "tool" | "permission" }>; last: boolean };

const FILE_TOOLS = new Set(["filesystem_write", "word_write", "slides_write", "excel_write"]);
const OFFICE = new Set(["word_write", "slides_write", "excel_write"]);
/** What's a file to have rather than code in a project: a card even when the chat has a folder. */
const TO_KEEP = /\.(docx|xlsx|pptx|pdf|csv|txt)$/i;

/** Whether a write is a file the user will want to take, not a step of work on a project. */
export function isCard(tool: string, path: string, loose = false): boolean {
  return FILE_TOOLS.has(tool) && (OFFICE.has(tool) || loose || TO_KEEP.test(path));
}

const pathOf = (args: Record<string, unknown> | undefined) => (typeof args?.path === "string" ? args.path : "");

export function blocksOf(parts: ChatPart[], making: Making[] = []): Block[] {
  const out: Block[] = [];
  let work: Extract<Block, { kind: "work" }> | null = null;
  let works = 0;
  let files = 0;
  let cards: Block[] = [];
  /** A tool the user said no to: the failure the agent notes after it says nothing new. */
  let refused: string | null = null;

  const open = () => {
    if (work) return work;
    work = { kind: "work", key: `work-${works}`, steps: [], first: works === 0, last: false };
    works += 1;
    out.push(work);
    return work;
  };
  const shut = () => {
    out.push(...cards);
    cards = [];
    work = null;
  };

  parts.forEach((part, i) => {
    if (part.kind === "tool") {
      if (part.ok === false && refused === part.tool) {
        refused = null;
        return;
      }
      refused = null;
      const block = open();
      block.steps.push(part);
      if (part.ok !== false && isCard(part.tool, part.file?.path ?? pathOf(part.args), part.file?.loose ?? part.loose) && (part.file || part.ok === undefined))
        cards.push({ kind: "file", key: `file-${files++}`, part, making: null });
      return;
    }
    if (part.kind === "permission") {
      // Waiting: it's asked over the box. Allowed: the step itself says so.
      if (part.resolution === "denied") refused = part.call.tool;
      if (part.resolution === "denied" || part.resolution === "reviewed") open().steps.push(part);
      return;
    }
    // The first line of work stands over the answer, even when there was nothing but thinking;
    // what was said before anything began (which model answers, tools left out) stands over it.
    if (works === 0 && part.kind !== "routed" && part.kind !== "council" && !(part.kind === "notice" && !part.action)) open();
    shut();
    if (part.kind === "task") {
      const prev = out[out.length - 1];
      if (prev?.kind === "tasks") prev.tasks.push(part);
      else out.push({ kind: "tasks", key: `tasks-${part.task_id}`, tasks: [part] });
      return;
    }
    out.push({ kind: "part", key: part.kind === "studio" ? `studio-${part.id}` : `${part.kind}-${i}`, part, last: i === parts.length - 1 });
  });
  if (works === 0) open();
  for (const next of making) {
    if (!next.path || !isCard(next.tool, next.path, next.loose)) continue;
    open();
    cards.push({ kind: "file", key: `file-${files++}`, part: null, making: next });
  }
  shut();
  const lastWork = out.findLast((b) => b.kind === "work");
  if (lastWork?.kind === "work") lastWork.last = true;
  return out;
}

/** The end of a long thought, from a place that only moves now and then, so the lines on
 *  screen don't shift with every word. */
export function thoughtTail(text: string): string {
  const STRIDE = 600;
  let start = Math.max(0, (Math.floor(text.length / STRIDE) - 1) * STRIDE);
  if (start) start = text.indexOf(" ", start) + 1 || start;
  return plainThought(text.slice(start));
}

/** Thinking as plain words: no headings, stars or empty lines. */
export function plainThought(text: string): string {
  return text
    .replace(/\*\*|__|`/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
