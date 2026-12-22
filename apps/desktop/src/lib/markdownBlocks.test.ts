import { describe, expect, it } from "vitest";
import { hasMath, prepareMath, splitBlocks } from "./markdownBlocks";

describe("prepareMath", () => {
  it.each([
    ["المعادلة $E = mc^2$ مشهورة", "المعادلة $$E = mc^2$$ مشهورة"],
    ["for $x$ and $\\alpha$", "for $$x$$ and $$\\alpha$$"],
    ["\\(a+b\\) here", "$$a+b$$ here"],
    ["$$E=mc^2$$", "$$\nE=mc^2\n$$"],
  ])("reads %s", (from, to) => expect(prepareMath(from)).toBe(to));

  it("draws \\[…\\] on lines of its own", () => {
    expect(prepareMath("so \\[ x^2 \\] then")).toBe("so \n\n$$\nx^2\n$$\n\n then");
  });

  it.each(["costs $5 and $10 today", "من $20 لـ $30", "run `echo $HOME and $PATH`", "```sh\necho $A=$B\n```", "US$5 = $5"])("leaves %s alone", (text) => {
    expect(prepareMath(text)).toBe(text);
    expect(hasMath(prepareMath(text))).toBe(false);
  });
});

describe("splitBlocks", () => {
  it("cuts at blank lines", () => {
    expect(splitBlocks("# a\n\nb\nc\n\n\nd")).toEqual(["# a", "b\nc", "d"]);
  });
  it("keeps code, equations and loose lists whole", () => {
    expect(splitBlocks("```py\na\n\nb\n```\n\nx")).toEqual(["```py\na\n\nb\n```", "x"]);
    expect(splitBlocks("$$\na\n\nb\n$$\n\nx")).toEqual(["$$\na\n\nb\n$$", "x"]);
    expect(splitBlocks("1. a\n\n2. b\n\n   more\n\nend")).toEqual(["1. a\n\n2. b\n\n   more", "end"]);
  });
  it("keeps code that is still being written whole", () => {
    expect(splitBlocks("x\n\n```\na\n\nb")).toEqual(["x", "```\na\n\nb"]);
  });
  it("doesn't cut text whose links are defined elsewhere", () => {
    const text = "see [a]\n\n[a]: https://x.com";
    expect(splitBlocks(text)).toEqual([text]);
  });
});
