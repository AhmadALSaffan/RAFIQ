import { describe, expect, it } from "vitest";
import type { ChatPart } from "../../lib/types";
import { applyEvent, type Draft } from "./draft";
import { previewOf } from "./filePreview";
import { blocksOf, isCard, thoughtTail } from "./work";

const text = (value: string) => ({ kind: "text", text: value }) as ChatPart;
const tool = (over: object = {}) => ({ kind: "tool", id: "t", tool: "shell_run", args: {}, ok: true, ...over }) as ChatPart;
const denied = (name: string) => ({ kind: "permission", id: "p", call: { tool: name, args: {} }, resolution: "denied" }) as unknown as ChatPart;
const kinds = (parts: ChatPart[], making = []) => blocksOf(parts, making).map((b) => b.kind);

describe("blocksOf", () => {
  it("puts one line of work over an answer that had no steps", () => {
    const blocks = blocksOf([text("hi")]);
    expect(blocks.map((b) => b.kind)).toEqual(["work", "part"]);
    expect(blocks[0]).toMatchObject({ first: true, last: true, steps: [] });
  });

  it("gathers the steps between two pieces of text", () => {
    const blocks = blocksOf([tool({ id: "1" }), tool({ id: "2" }), text("a"), tool({ id: "3" }), text("b")]);
    expect(blocks.map((b) => b.kind)).toEqual(["work", "part", "work", "part"]);
    expect(blocks.filter((b) => b.kind === "work").map((b) => b.steps.length)).toEqual([2, 1]);
    expect(blocks[2]).toMatchObject({ first: false, last: true });
  });

  it("shows a file it made as a card after the steps", () => {
    const made = tool({ tool: "excel_write", args: { path: "a.xlsx" }, file: { dir: "d", path: "a.xlsx", size: 1, loose: true } });
    expect(kinds([made, text("done")])).toEqual(["work", "file", "part"]);
    expect(kinds([tool({ tool: "excel_write", args: { path: "a.xlsx" }, ok: false })])).toEqual(["work"]);
  });

  it("says a refusal once, and nothing about a question still waiting", () => {
    const [work] = blocksOf([denied("shell_run"), tool({ ok: false })]);
    expect(work.kind === "work" && work.steps.map((s) => s.kind)).toEqual(["permission"]);
    const waiting = { ...denied("shell_run"), resolution: "pending" } as ChatPart;
    expect(blocksOf([waiting])[0]).toMatchObject({ steps: [] });
  });

  it("keeps the card's place from being written to written", () => {
    const making = blocksOf([], [{ tool: "word_write", path: "a.docx", loose: true }]);
    const written = blocksOf([tool({ tool: "word_write", args: { path: "a.docx" }, ok: undefined })]);
    expect(making.map((b) => b.key)).toEqual(written.map((b) => b.key));
  });
});

describe("isCard", () => {
  it("leaves code in a project as a step", () => {
    expect(isCard("filesystem_write", "src/main.ts")).toBe(false);
    expect(isCard("filesystem_write", "main.ts", true)).toBe(true);
    expect(isCard("filesystem_write", "list.csv")).toBe(true);
    expect(isCard("shell_run", "list.csv", true)).toBe(false);
  });
});

describe("what's being written", () => {
  const empty: Draft = { parts: [], reasoning: "" };
  it("is announced by its tool, then its file, and goes when the call arrives", () => {
    let draft = applyEvent(empty, { type: "preparing", tool: "word_write" });
    draft = applyEvent(draft, { type: "preparing", tool: "word_write", path: "a.docx", loose: true });
    expect(draft.making).toEqual([{ tool: "word_write", path: "a.docx", loose: true }]);
    draft = applyEvent(draft, { type: "tool_call", id: "1", tool: "word_write", args: { path: "a.docx" } });
    expect(draft.making).toBeUndefined();
    expect(draft.parts[0]).toMatchObject({ kind: "tool", loose: true });
  });
});

describe("previewOf", () => {
  it("reads a sheet, a table of commas, slides, and plain words", () => {
    expect(previewOf("excel_write", { sheets: [{ rows: [["a", "b"], [1, { value: 2 }]] }] }, "xlsx")).toMatchObject({ head: ["a", "b"], rows: [["1", "2"]], total: 1 });
    expect(previewOf("filesystem_write", { content: 'x,"y"\n1,2\n' }, "csv")).toMatchObject({ columns: 2, head: ["x", "y"], rows: [["1", "2"]] });
    expect(previewOf("slides_write", { outline: "# T\n## One\ntext\n## Two" }, "pptx")?.rows).toEqual([["1. One"], ["2. Two"]]);
    expect(previewOf("word_write", { content: "# **Title**\n\n- point" }, "docx")?.rows).toEqual([["Title"], ["point"]]);
  });

  it("has nothing to show for an empty or broken call", () => {
    expect(previewOf("excel_write", { sheets: "?" }, "xlsx")).toBeNull();
    expect(previewOf("filesystem_write", {}, "txt")).toBeNull();
  });
});

it("moves the end of a long thought only now and then", () => {
  const long = "word ".repeat(400);
  expect(thoughtTail(long + "a")).toBe(thoughtTail(long) + " a");
});
