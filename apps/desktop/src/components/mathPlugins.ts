/** Equations (KaTeX), loaded only once a reply has one: see Markdown.tsx. */

import "katex/dist/katex.min.css";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import type { Options } from "react-markdown";

export const remarkMathPlugins: NonNullable<Options["remarkPlugins"]> = [[remarkMath, { singleDollarTextMath: false }]];
// A formula KaTeX can't read shows as it was written, in the text's own colour.
export const rehypeMathPlugins: NonNullable<Options["rehypePlugins"]> = [[rehypeKatex, { throwOnError: false, strict: false, errorColor: "currentColor" }]];
