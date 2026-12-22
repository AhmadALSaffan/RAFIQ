import { describe, expect, it } from "vitest";
import { linePieces, tokenize } from "./highlight";

const kindOf = (code: string, language: string, text: string) => tokenize(code, language).find((x) => x.text === text)?.kind;

describe("code colouring", () => {
  it.each([
    ["python", "x = 7 // 2  # half", "# half"],
    ["bash", "ls -la # files", "# files"],
    ["sql", "SELECT 1 -- one", "-- one"],
    ["c++", "int a; // here", "// here"],
    ["css", "/* top */ a{}", "/* top */"],
  ])("knows a comment in %s", (language, code, comment) => {
    expect(kindOf(code, language, comment)).toBe("comment");
  });

  it("doesn't mistake other things for comments", () => {
    expect(tokenize("a { color: #fff; }", "css").some((x) => x.kind === "comment")).toBe(false);
    expect(tokenize("x = 7 // 2", "python").some((x) => x.kind === "comment")).toBe(false);
    expect(tokenize("echo ${#name}", "bash").some((x) => x.kind === "comment")).toBe(false);
  });

  it("colours names by what follows them", () => {
    expect(kindOf('{"a": "b"}', "json", '"a"')).toBe("property");
    expect(kindOf('{"a": "b"}', "json", '"b"')).toBe("string");
    expect(kindOf("def run(x):", "python", "run")).toBe("function");
    expect(kindOf("</div>", "html", "div")).toBe("tag");
  });

  it("gives the source back unchanged", () => {
    const code = "def f():\n    '''doc'''\n    return \"عربي\" # تعليق\n";
    expect(tokenize(code, "python").map((x) => x.text).join("")).toBe(code);
    expect(linePieces(code.repeat(40)).join("")).toBe(code.repeat(40));
  });

  it("stays quick on a long file", () => {
    const code = "const value = call(1, 'x'); // note\n".repeat(700);
    const from = performance.now();
    tokenize(code, "ts");
    expect(performance.now() - from).toBeLessThan(250);
  });
});
