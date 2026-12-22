/**
 * Getting a reply's Markdown ready to draw: its equations written the one way the math plugin
 * reads safely, and the text cut into blocks that can be drawn (and kept) one by one — while a
 * reply streams in, only its last block changes.
 */

// Left as they are: code (inline and fenced) and links.
const VERBATIM = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\]\([^)\n]*\)|https?:\/\/\S+)/g;

/** Between single dollars: an equation, or two prices in a sentence ("$5 and $10")? */
export function looksLikeMath(inside: string): boolean {
  if (/^\s|\s$/.test(inside) || /[؀-ۿ]/.test(inside)) return false;
  // A lone symbol ($x$, $\pi$, $x_1$), or something only an equation has.
  return /^[A-Za-z]['′]?$/.test(inside) || /[\\^_=<>{}]/.test(inside) || /^[A-Za-z0-9.]+\s*[+\-*/]\s*[A-Za-z0-9.]+$/.test(inside);
}

/** Equations as `$$…$$`, inline or on lines of their own; every other dollar stays a dollar. */
export function prepareMath(text: string): string {
  if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return text;
  return text
    .split(VERBATIM)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n\n$$\n${m.trim()}\n$$\n\n`)
            .replace(/\\\(([^\n]+?)\\\)/g, (_, m: string) => `$$${m.trim()}$$`)
            .replace(/^[ \t]*\$\$([^$\n]+)\$\$[ \t]*$/gm, (_, m: string) => `$$\n${m.trim()}\n$$`)
            .replace(/(?<![\\$\w])\$([^$\n]+?)\$(?![\w$])/g, (all, m: string) => (looksLikeMath(m) ? `$$${m}$$` : all)),
    )
    .join("");
}

export const hasMath = (prepared: string): boolean => /\$\$[\s\S]+?\$\$/.test(prepared);

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const LIST = /^\s*(?:[-*+]|\d+[.)])\s/;

/** Whole blocks of Markdown: cut at blank lines, but never inside code, an equation, a list or
 *  something indented under it. Text whose parts refer to each other stays in one piece. */
export function splitBlocks(text: string): string[] {
  if (/^\s{0,3}\[[^\]]+\]:\s/m.test(text)) return [text];
  const out: string[] = [];
  let block: string[] = [];
  let fence: string | null = null;
  let math = false;
  let gap = false;
  const close = () => {
    while (block.length && !block[block.length - 1].trim()) block.pop();
    if (block.length) out.push(block.join("\n"));
    block = [];
  };
  for (const line of text.split("\n")) {
    if (fence) {
      block.push(line);
      if (line.trim().startsWith(fence) && !line.trim().slice(fence.length).replace(/[`~]/g, "").trim()) fence = null;
      continue;
    }
    if (math) {
      block.push(line);
      if (line.trim().endsWith("$$")) math = false;
      continue;
    }
    if (!line.trim()) {
      gap = true;
      block.push(line);
      continue;
    }
    if (gap && block.length) {
      const inList = LIST.test(block.find((l) => l.trim()) ?? "");
      if (!/^\s{2,}|^\t/.test(line) && !(inList && LIST.test(line))) close();
    }
    gap = false;
    const opened = FENCE.exec(line);
    if (opened) fence = opened[1];
    else if (/^\s*\$\$\s*$/.test(line)) math = true;
    block.push(line);
  }
  close();
  return out;
}
