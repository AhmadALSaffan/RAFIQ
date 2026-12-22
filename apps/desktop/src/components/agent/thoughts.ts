/** The model's reasoning cut into pieces that read as steps (drawn by chat/WorkGroup.tsx). */

import { createContext } from "react";

/** True where the thinking should stay folded until asked for (design and motion sessions). */
export const FoldThoughts = createContext(false);

const MAX_STEPS = 40;

/** Paragraphs of thought; a very long single paragraph is cut at sentence ends. */
export function thoughtSteps(text: string): string[] {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const p of paras) {
    if (p.length <= 600) {
      out.push(p);
      continue;
    }
    let chunk = "";
    for (const sentence of p.split(/(?<=[.!?؟。])\s+/)) {
      if (chunk && chunk.length + sentence.length > 420) {
        out.push(chunk.trim());
        chunk = "";
      }
      chunk += `${sentence} `;
    }
    if (chunk.trim()) out.push(chunk.trim());
  }
  // Short paragraphs ("Palette:", "Fonts:") join the ones around them, so a long think reads
  // as a handful of steps, not a thousand.
  const merged: string[] = [];
  for (const step of out) {
    const last = merged[merged.length - 1];
    if (last !== undefined && (last.length < 280 || step.length < 80) && last.length + step.length < 700) merged[merged.length - 1] = `${last}\n${step}`;
    else merged.push(step);
  }
  // A very long think (a whole motion scene worked out) still reads as at most 40 steps.
  if (merged.length <= MAX_STEPS) return merged;
  const per = Math.ceil(merged.length / MAX_STEPS);
  return Array.from({ length: Math.ceil(merged.length / per) }, (_, i) => merged.slice(i * per, (i + 1) * per).join("\n"));
}
