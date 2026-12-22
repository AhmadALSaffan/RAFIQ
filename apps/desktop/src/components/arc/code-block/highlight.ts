/**
 * Light syntax colouring: one pass over the source, no language server. Which characters open
 * a comment depends on the language — `#` is one in Python and a colour in CSS, `//` is one in
 * C++ and a division in Python.
 */

export type TokenKind = "comment" | "string" | "number" | "keyword" | "type" | "function" | "property" | "tag" | "punctuation";
export interface Token {
  text: string;
  kind?: TokenKind;
}

const KEYWORDS = new Set(
  ("abstract as async await break case catch class const constexpr continue default defer def del delete do elif else end enum except export extends extern finally fn for foreach from func function get global go goto if impl implements import in instanceof interface is lambda let local match mod module mut namespace new nil nonlocal not of operator or and override package pass private protected pub public raise readonly ref return self set static struct super switch template then this throw throws trait try type typedef typename typeof union unless unsafe until use using var virtual void when where while with yield " +
    "SELECT FROM WHERE INSERT INTO VALUES UPDATE DELETE JOIN LEFT RIGHT INNER OUTER ON GROUP ORDER BY HAVING LIMIT CREATE TABLE INDEX ALTER DROP AND OR NOT NULL AS DISTINCT UNION PRIMARY KEY REFERENCES " +
    "true false null undefined None True False NaN Infinity").split(" "),
);
const TYPES = new Set(
  "Array Boolean Date Error Map Number Promise Record Set String ReactNode HTMLElement HTMLButtonElement Event unknown never void any boolean number string object int float double char bool long short unsigned signed size_t str list dict tuple bytes auto u8 u16 u32 u64 i8 i16 i32 i64 f32 f64 usize Vec Option Result vector map".split(" "),
);

const HASH = new Set("python py ruby rb bash sh shell zsh console yaml yml toml ini conf r perl pl make makefile dockerfile docker powershell ps1 elixir ex nim julia jl gitignore env properties graphql coffee tcl".split(" "));
const DASH = new Set("sql lua haskell hs ada elm psql mysql sqlite".split(" "));
const NO_SLASH = new Set([...HASH, ...DASH, "html", "xml", "svg", "markdown", "md", "json", "text", "txt", "plaintext"]);
const PLAIN = new Set("text txt plaintext plain output log markdown md".split(" "));
const TRIPLE = new Set(["python", "py"]);
const TAGS = new Set("tsx jsx html vue svelte xml svg".split(" "));

const BODY = String.raw`<!--[\s\S]*?(?:-->|$)|` + "`(?:\\\\.|[^`\\\\])*`" + String.raw`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b\d[\d_]*(?:\.\d+)?\b|[A-Za-z_$][\w$]*|[{}[\]();,.<>:=+*/!?|&%^~-]`;
const patterns = new Map<string, RegExp>();

function patternFor(language: string): RegExp {
  let made = patterns.get(language);
  if (!made) {
    const starts: string[] = [];
    if (TRIPLE.has(language)) starts.push(String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)`);
    // `$#`, `${#x}` and `foo#bar` aren't comments: one starts a word of its own.
    if (HASH.has(language)) starts.push(String.raw`(?<![^\s;])#[^\n]*`);
    if (DASH.has(language)) starts.push(String.raw`--[^\n]*`);
    if (!NO_SLASH.has(language)) starts.push(String.raw`(?<!:)\/\/[^\n]*`);
    if (!NO_SLASH.has(language) || language === "sql") starts.push(String.raw`\/\*[\s\S]*?(?:\*\/|$)`);
    made = new RegExp([...starts, BODY].join("|"), "g");
    patterns.set(language, made);
  }
  return made;
}

const space = (code: string, at: number): number => {
  while (code[at] === " " || code[at] === "\t") at += 1;
  return at;
};

/** The source cut into coloured pieces, in order; joined, they are the source again. */
export function tokenize(code: string, language: string): Token[] {
  if (PLAIN.has(language)) return code ? [{ text: code }] : [];
  const tags = TAGS.has(language);
  const css = language === "css" || language === "scss" || language === "less";
  const out: Token[] = [];
  let cursor = 0;
  for (const match of code.matchAll(patternFor(language))) {
    const text = match[0];
    const at = match.index;
    const end = at + text.length;
    const first = text[0];
    let kind: TokenKind | undefined;
    if (first === "#" || (text.length > 1 && /^(?:\/\/|\/\*|<!--|--)/.test(text))) kind = "comment";
    else if (first === '"' || first === "'" || first === "`") kind = language === "json" && code[space(code, end)] === ":" ? "property" : "string";
    else if (first >= "0" && first <= "9") kind = "number";
    else if (/[A-Za-z_$]/.test(first)) {
      if (tags && (code[at - 1] === "<" || (code[at - 1] === "/" && code[at - 2] === "<"))) kind = "tag";
      else if (!css && KEYWORDS.has(text)) kind = "keyword";
      else if (!css && TYPES.has(text)) kind = "type";
      else {
        const next = code[space(code, end)];
        if (next === "(") kind = "function";
        else if ((css && next === ":") || (tags && next === "=") || (language === "yaml" || language === "yml" ? next === ":" : false)) kind = "property";
      }
    } else kind = "punctuation";
    if (!kind) continue;
    if (at > cursor) out.push({ text: code.slice(cursor, at) });
    out.push({ text, kind });
    cursor = end;
  }
  if (cursor < code.length) out.push({ text: code.slice(cursor) });
  return out;
}

/** Whole lines in pieces of about `size` lines: code still arriving colours only its last piece. */
export function linePieces(code: string, size = 30): string[] {
  const out: string[] = [];
  let start = 0;
  let lines = 0;
  for (let i = code.indexOf("\n"); i !== -1; i = code.indexOf("\n", i + 1)) {
    lines += 1;
    if (lines % size === 0) {
      out.push(code.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < code.length) out.push(code.slice(start));
  return out;
}
