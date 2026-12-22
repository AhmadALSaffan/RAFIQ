/**
 * The in-progress assistant reply.
 *
 * A reply arrives as a stream of small events; this reducer folds them into the ordered
 * parts the transcript renders (text, tool steps, permission prompts, created tasks).
 * Pure on purpose — it's the piece worth unit-testing.
 */

import type { ChatStreamEvent } from "../../lib/api";
import type { ChatPart, TurnUsage } from "../../lib/types";

export type Draft = {
  parts: ChatPart[];
  reasoning: string;
  usage?: TurnUsage;
  /** Which try this is, while the provider is being asked again. */
  retrying?: number;
  /** The connection to the agent dropped; it's being picked back up. */
  offline?: boolean;
  /** The steps the model is still writing out (a whole file can take a minute), in order. */
  making?: Making[];
  /** Where in `reasoning` the thinking since the last step begins. */
  thoughtFrom?: number;
};

export interface Making {
  tool: string;
  path?: string;
  /** The chat has no folder: what it writes is a file for the user. */
  loose?: boolean;
}

/** Tool steps the transcript never shows — internal reading, not work the user asked for. */
export const SILENT_TOOLS = new Set(["skill_read", "skill_list"]);
// Shown as their own card (StudioCard) once they work; a failure still shows the tool.
export const CARD_TOOLS = new Set(["design_start", "motion_start"]);

/** Announced twice: by its tool as it begins, then with the file it's for. */
function announce(making: Making[] = [], ev: Making): Making[] {
  const last = making[making.length - 1];
  return ev.path && last && !last.path && last.tool === ev.tool ? [...making.slice(0, -1), ev] : [...making, ev];
}

/** The first one written with that tool has arrived, or was given up. */
function arrived(making: Making[] | undefined, tool: string | undefined): Making[] | undefined {
  const at = making?.findIndex((m) => m.tool === tool) ?? -1;
  if (!making || at < 0) return making;
  return making.length === 1 ? undefined : making.filter((_, i) => i !== at);
}

export function applyEvent(before: Draft, ev: ChatStreamEvent): Draft {
  if (ev.type === "retrying") return { ...before, retrying: ev.attempt };
  // Anything arriving means the try went through.
  let draft = before.retrying === undefined ? before : { ...before, retrying: undefined };
  if (ev.type === "preparing") return { ...draft, making: announce(draft.making, { tool: ev.tool, path: ev.path, loose: ev.loose }) };
  const loose = draft.making?.some((m) => m.loose) || undefined;
  if (draft.making) {
    if (ev.type === "delta") draft = { ...draft, making: undefined };
    if (ev.type === "tool_call") draft = { ...draft, making: arrived(draft.making, ev.tool) };
    if (ev.type === "permission_resolved" && ev.resolution === "denied") {
      const asked = draft.parts.find((p) => p.kind === "permission" && p.id === ev.id);
      draft = { ...draft, making: arrived(draft.making, asked?.kind === "permission" ? asked.call.tool : undefined) };
    }
  }
  const parts = draft.parts;
  switch (ev.type) {
    case "routed":
      return { ...draft, parts: [ev.part, ...parts] };
    case "notice":
      return { ...draft, parts: [...parts, ev.part] };
    case "citations": {
      // One list per reply, grown with every search.
      const at = parts.findIndex((p) => p.kind === "citations");
      return { ...draft, parts: at < 0 ? [...parts, ev.part] : parts.map((p, i) => (i === at ? ev.part : p)) };
    }
    case "reasoning":
      return { ...draft, reasoning: draft.reasoning + ev.text };
    case "delta": {
      const last = parts[parts.length - 1];
      if (last?.kind === "text") return { ...draft, parts: [...parts.slice(0, -1), { ...last, text: last.text + ev.text }] };
      return { ...draft, parts: [...parts, { kind: "text", text: ev.text }] };
    }
    case "retract": {
      // an answer the chat sent back to be redone: its text comes off the screen
      const last = parts[parts.length - 1];
      if (last?.kind !== "text" || !last.text.endsWith(ev.text)) return draft;
      const rest = last.text.slice(0, last.text.length - ev.text.length);
      return { ...draft, parts: rest ? [...parts.slice(0, -1), { ...last, text: rest }] : parts.slice(0, -1) };
    }
    case "tool_call":
      return { ...draft, thoughtFrom: draft.reasoning.length, parts: [...parts, { kind: "tool", id: ev.id, tool: ev.tool, args: ev.args, loose }] };
    case "tool_result":
      return { ...draft, parts: parts.map((p) => (p.kind === "tool" && p.id === ev.id ? { ...p, ok: ev.ok, output: ev.output, ...(ev.file ? { file: ev.file } : {}) } : p)) };
    case "permission":
      return { ...draft, parts: [...parts, { kind: "permission", id: ev.id, call: ev.call, resolution: "pending" }] };
    case "permission_resolved":
      return { ...draft, parts: parts.map((p) => (p.kind === "permission" && p.id === ev.id ? { ...p, resolution: ev.resolution } : p)) };
    case "usage":
      return {
        ...draft,
        usage: {
          prompt_tokens: ev.prompt_tokens,
          completion_tokens: ev.completion_tokens,
          cached_tokens: ev.cached_tokens,
          cost_usd: ev.cost_usd,
          tokens_per_second: ev.tokens_per_second,
          first_token_seconds: ev.first_token_seconds,
          context_tokens: ev.context_tokens,
          context_window: ev.context_window,
        },
      };
    case "task_created":
      return { ...draft, parts: [...parts, { kind: "task", task_id: ev.task.id, title: ev.task.title }] };
    case "studio_created":
      return { ...draft, parts: [...parts, { kind: "studio", ...ev.item }] };
    default:
      return draft;
  }
}

export function textOf(parts: ChatPart[]): string {
  return parts.map((p) => (p.kind === "text" ? p.text : "")).join("");
}
