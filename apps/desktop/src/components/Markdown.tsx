import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactElement } from "react";
import { CodeBlock } from "./arc/code-block/code-block";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { isolateMentions } from "../lib/bidi";
import { hasMath, prepareMath, splitBlocks } from "../lib/markdownBlocks";
import { CitationChip, linkCitations } from "../features/chat/citations";

// Past this many lines a block opens folded to a fixed height: a design's whole HTML or a
// motion scene streams in as one block, and a chat that grows with every line drags the
// reader down with it.
const FOLD_LINES = 16;

/** The block being written right now (its code takes its folded height at once). */
const Live = createContext(false);

function Code({ className, children }: { className?: string; children?: React.ReactNode }) {
  const live = useContext(Live);
  const language = /language-([^\s]+)/.exec(className ?? "")?.[1];
  const code = String(children ?? "");
  if (language || code.includes("\n")) {
    return <CodeBlock language={language ?? "text"} code={code.replace(/\n$/, "")} maxLines={FOLD_LINES} live={live} />;
  }
  return (
    <code className="md-inline" dir="ltr">
      {children}
    </code>
  );
}

// One table for good: with a new one per render React takes every code block down and builds
// it again on each word of a streaming reply.
const COMPONENTS: Components = {
  pre: ({ children }) => <>{children}</>,
  code: Code,
  a: ({ href, children }) =>
    href?.startsWith("#cite-kb-") ? (
      <CitationChip id={href.slice(6)} />
    ) : (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
};
const GFM: NonNullable<Options["remarkPlugins"]> = [remarkGfm];

type MathPlugins = typeof import("./mathPlugins");
let math: MathPlugins | null = null;

/** The equation plugins, once `needed`; until they've loaded the source shows as it is. */
function useMath(needed: boolean): MathPlugins | null {
  const [, loaded] = useState(math !== null);
  useEffect(() => {
    if (!needed || math) return;
    let here = true;
    void import("./mathPlugins")
      .then((m) => {
        math = m;
        if (here) loaded(true);
      })
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, [needed]);
  return needed ? math : null;
}

// Blocks already parsed, by their text: opening a chat again draws it without reading its
// Markdown again.
const MOST = 1500;
const parsed = new Map<string, ReactElement>();

function parse(source: string, plugins: MathPlugins | null): ReactElement {
  // [kb-…] citations from an agent's knowledge base become numbered links (features/chat/citations.tsx);
  // @ملف / #مهمة inside Arabic prose would otherwise flip the sentence around them.
  return ReactMarkdown({
    remarkPlugins: plugins ? [...GFM, ...plugins.remarkMathPlugins] : GFM,
    rehypePlugins: plugins?.rehypeMathPlugins,
    components: COMPONENTS,
    children: linkCitations(isolateMentions(source)),
  });
}

function kept(source: string, plugins: MathPlugins | null): ReactElement {
  const key = plugins ? `$${source}` : ` ${source}`;
  let made = parsed.get(key);
  if (made) parsed.delete(key);
  else made = parse(source, plugins);
  parsed.set(key, made);
  if (parsed.size > MOST) parsed.delete(parsed.keys().next().value!);
  return made;
}

const Block = memo(function Block({ source, live, plugins }: { source: string; live: boolean; plugins: MathPlugins | null }) {
  return <Live.Provider value={live}>{live ? parse(source, plugins) : kept(source, plugins)}</Live.Provider>;
});

export const Markdown = memo(function Markdown({ text, live = false }: { text: string; live?: boolean }) {
  const { blocks, equations } = useMemo(() => {
    const prepared = prepareMath(text);
    return { blocks: splitBlocks(prepared), equations: hasMath(prepared) };
  }, [text]);
  const plugins = useMath(equations);
  return (
    <div className="md" dir="auto">
      {blocks.map((source, i) => (
        // Blocks are only ever added at the end, so the place is the identity.
        <Block key={i} source={source} live={live && i === blocks.length - 1} plugins={plugins && hasMath(source) ? plugins : null} />
      ))}
    </div>
  );
});
