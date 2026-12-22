/** The first lines of a file the model wrote, from what it was asked to write: nothing is
 *  read from the disk for it. */

export interface Peek {
  columns: number;
  head: string[] | null;
  /** What can be shown (the first ones). */
  rows: string[][];
  /** How many there are. */
  total: number;
  code: boolean;
}

/** Shown at most, once asked for the rest. */
const ROWS = 30;
const COLUMNS = 4;
const CODE = new Set(["html", "css", "js", "ts", "tsx", "jsx", "json", "py", "xml", "yml", "yaml", "sql", "sh", "ps1"]);

const cell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return cell((value as Record<string, unknown>).value ?? "");
  return String(value);
};
const plain = (line: string) =>
  line
    .replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/, "")
    .replace(/\*\*|__|`/g, "")
    .trim();

function table(rows: string[][]): Peek | null {
  const columns = Math.min(COLUMNS, Math.max(0, ...rows.slice(0, ROWS).map((r) => r.length)));
  if (!columns) return null;
  const [head, ...rest] = rows;
  return { columns, head: head ?? null, rows: rest.slice(0, ROWS), total: rest.length, code: false };
}

function lines(all: string[], code: boolean): Peek | null {
  return all.length ? { columns: 1, head: null, rows: all.slice(0, ROWS).map((l) => [l.slice(0, 400)]), total: all.length, code } : null;
}

export function previewOf(tool: string, args: Record<string, unknown>, ext: string): Peek | null {
  if (tool === "excel_write") {
    const sheets = Array.isArray(args.sheets) ? (args.sheets as { rows?: unknown }[]) : [];
    const rows = Array.isArray(sheets[0]?.rows) ? (sheets[0].rows as unknown[]) : [];
    return table(rows.filter(Array.isArray).map((r) => r.map(cell)));
  }
  if (tool === "slides_write") {
    const titles = String(args.outline ?? "").split("\n").filter((l) => /^##\s/.test(l));
    return lines(titles.map((l, i) => `${i + 1}. ${plain(l)}`), false);
  }
  const text = String(args.content ?? "");
  if (ext === "csv") return table(text.split("\n").filter((l) => l.trim()).slice(0, 2000).map((l) => l.split(/[,;\t]/).map((c) => c.replace(/^"|"$/g, ""))));
  const code = CODE.has(ext);
  const all = text.split("\n").filter((l) => l.trim());
  return lines(code ? all : all.map(plain).filter((l) => l && !/^[-|:\s]+$/.test(l)), code);
}
