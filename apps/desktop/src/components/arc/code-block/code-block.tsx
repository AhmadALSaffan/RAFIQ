/* Arc UI (code-block) by Elia Kuratli, MIT — adapted for Rafiq (icons, tokens, RTL, language). See THIRD_PARTY_NOTICES.md. */
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, FileCode2 } from "../lib/icons";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import { motionTokens } from "../lib/motion-tokens";
import { CopyButton } from "../copy-button/copy-button";
import styles from "./code-block.module.css";
import { linePieces, tokenize } from "./highlight";
import { t } from "../../../i18n";

export interface CodeBlockProps {
  /** Source shown in the block and copied by the action. */
  code: string;
  /** File name displayed in the header. */
  filename?: string;
  /** Used for the header label and lightweight syntax highlighting. */
  language?: string;
  /** Collapse longer sources to this many lines, with a toggle that expands the rest in place. */
  maxLines?: number;
  /** Still being written (a reply streaming in): no swap animation per token. */
  live?: boolean;
}

// Past this size the colouring costs more than it gives (a whole page of HTML streaming in).
const HIGHLIGHT_LIMIT = 24_000;

function normaliseLanguage(language: string) {
  return language.toLowerCase().replace(/^\./, "");
}

/** Coloured source; memoised, so a piece that didn't change isn't coloured again. */
const Coloured = memo(function Coloured({ code, language }: { code: string; language: string }) {
  return <>{tokenize(code, language).map((token, i) => (token.kind ? <span className={styles[token.kind]} key={i}>{token.text}</span> : token.text))}</>;
});

const textEnter = { duration: motionTokens.duration.standard, ease: [...motionTokens.ease.enter] } as const;
const textExit = { duration: motionTokens.duration.instant, ease: [...motionTokens.ease.standard] } as const;

/** Text that changes in place: the new words rise in with a soft blur while the old ones leave upward, faster. */
function SwapText({ value, reduced }: { value: string; reduced: boolean }) {
  return <AnimatePresence initial={false}>
    <motion.span key={value} className={styles.swapText} initial={reduced ? false : { opacity: 0, y: "0.3em", filter: `blur(${motionTokens.blur.soft}px)` }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: "-0.3em", filter: `blur(${motionTokens.blur.subtle}px)`, transition: textExit }} transition={reduced ? { duration: 0 } : textEnter}>{value}</motion.span>
  </AnimatePresence>;
}

/** A new file name swaps in while its box follows the new width on a spring, then returns to auto so it can still truncate. */
function FileName({ name, reduced }: { name: string; reduced: boolean }) {
  const sizer = useRef<HTMLSpanElement>(null);
  const rest = useRef(0);
  const width = useMotionValue<number | "auto">("auto");
  useEffect(() => {
    const node = sizer.current;
    if (!node) return;
    const observer = new ResizeObserver(() => { rest.current = node.offsetWidth; });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const moving = width.get(), to = sizer.current?.offsetWidth ?? 0;
    const from = typeof moving === "number" ? moving : rest.current;
    rest.current = to;
    if (reduced || !from || !to || Math.abs(from - to) < 1) { width.jump("auto"); return; }
    width.jump(from);
    const controls = animate(width, to, { ...motionTokens.spring.morph, onComplete: () => width.jump("auto") });
    return () => controls.stop();
  }, [name, reduced, width]);
  return <motion.span className={`${styles.swap} ${styles.filename}`} style={{ width }}>
    <span ref={sizer} className={styles.sizer} aria-hidden="true">{name}</span>
    <span className={styles.swapStack} aria-hidden="true"><SwapText value={name} reduced={reduced} /></span>
    <span className={styles.srOnly}>{name}</span>
  </motion.span>;
}

export function CodeBlock({ code, filename, language = "tsx", maxLines, live = false }: CodeBlockProps) {
  const displayLanguage = normaliseLanguage(language);
  const reduced = useReducedMotion() ?? false;
  const preId = useId();
  const lineCount = code.split("\n").length;
  const collapsible = maxLines != null && maxLines > 0 && lineCount > maxLines;
  // Rafiq: while the code streams in, the block takes its folded height at once (the chat grows
  // one step, not a line at a time) and shows the newest lines, like a terminal.
  const holding = live && maxLines != null && maxLines > 0;
  const [expanded, setExpanded] = useState(false);
  const open = (!collapsible || expanded) && !holding;
  const preRef = useRef<HTMLPreElement>(null);
  const measured = useRef<{ full: number; fold: number } | null>(null);
  // Before the first measurement the clip height comes from CSS, so the server render is already collapsed.
  const height = useMotionValue<number | string>(open ? "auto" : "var(--code-collapsed)");
  const target = useRef({ open, reduced, holding });
  const settleRef = useRef<(instant: boolean) => void>(() => {});

  // The source area follows its content on a spring: expanding, collapsing, and new code all resize smoothly.
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (!pre) return;
    const settle = (instant: boolean) => {
      const sizes = measured.current;
      if (!sizes) return;
      // The folded height is decided here, from the live state, so the end of a stream settles at once.
      const next = target.current.open ? sizes.full : target.current.holding ? sizes.fold : Math.min(sizes.full, sizes.fold);
      if (instant || target.current.reduced || typeof height.get() !== "number") height.jump(next);
      else animate(height, next, motionTokens.spring.smooth);
    };
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(pre);
      const full = pre.offsetHeight;
      const fold = maxLines ? Math.round(maxLines * parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)) : full;
      const first = !measured.current;
      measured.current = { full, fold };
      settle(first);
    });
    observer.observe(pre);
    settleRef.current = settle;
    return () => observer.disconnect();
  }, [height, maxLines]);
  useLayoutEffect(() => { target.current = { open, reduced, holding }; settleRef.current(false); }, [open, reduced, holding]);
  // Streaming: keep the newest line in view inside the block; done: back to the top.
  const viewportRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = viewportRef.current;
    if (view) view.scrollTop = holding ? view.scrollHeight : 0;
  }, [code, holding]);
  const expandLabels = [t("اعرض كل الأسطر ({0})", { 0: lineCount }), t("اعرض أقل")] as const;

  return (
    <section className={styles.block} aria-label={t("كود {0}", { 0: filename ?? displayLanguage })} style={maxLines ? { "--code-lines": maxLines } as CSSProperties : undefined}>
      <header className={styles.header}>
        <div className={styles.file}>
          <FileCode2 size={16} strokeWidth={1.75} aria-hidden="true" />
          {filename ? <FileName name={filename} reduced={reduced} /> : <span className={styles.filename}>{t("الكود")}</span>}
          <span className={styles.language}>{displayLanguage}</span>
        </div>
        <CopyButton value={code} label={t("نسخ")} />
      </header>
      <motion.div ref={viewportRef} className={styles.viewport} style={{ height }}>
        <pre ref={preRef} id={preId} className={styles.pre} tabIndex={0} aria-label={t("الكود")} dir="ltr">
          {/* A chat holds dozens of these: the source is plain text, with no animation of its own. */}
          <code className={styles.code}>{code.length > HIGHLIGHT_LIMIT ? code : live ? linePieces(code).map((piece, i) => <Coloured key={i} code={piece} language={displayLanguage} />) : <Coloured code={code} language={displayLanguage} />}</code>
        </pre>
      </motion.div>
      {collapsible && !holding && <button type="button" className={styles.expand} aria-expanded={expanded} aria-controls={preId} onClick={() => setExpanded(value => !value)}>
        {/* Both labels reserve the cell, so the chevron never moves when the words change. */}
        <span className={styles.swap} aria-hidden="true">{expandLabels.map(text => <span key={text} className={styles.reserve}>{text}</span>)}<span className={styles.swapStack}><SwapText value={expandLabels[expanded ? 1 : 0]} reduced={reduced} /></span></span>
        <span className={styles.srOnly}>{expandLabels[expanded ? 1 : 0]}</span>
        <motion.span className={styles.chevron} aria-hidden="true" initial={false} animate={{ rotate: expanded ? 180 : 0 }} transition={reduced ? { duration: 0 } : motionTokens.spring.snappy}><ChevronDown size={16} strokeWidth={1.75} /></motion.span>
      </button>}
    </section>
  );
}
