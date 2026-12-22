import { describe, expect, it, vi } from "vitest";
import { cell, reuse, same } from "./cached";

describe("cached lists", () => {
  it("keeps the same reference when nothing changed", async () => {
    let answer = [{ id: "a", n: 1 }, { id: "b", n: 1 }];
    const c = cell(async () => answer.map((x) => ({ ...x })));
    await c.refresh();
    const first = c.get().data!;
    const heard = vi.fn();
    c.subscribe(heard);
    await c.refresh();
    expect(c.get().data).toBe(first);
    expect(heard).not.toHaveBeenCalled();

    answer = [{ id: "a", n: 1 }, { id: "b", n: 2 }];
    await c.refresh();
    expect(c.get().data![0]).toBe(first[0]);
    expect(c.get().data![1]).not.toBe(first[1]);
  });

  it("shares one request between two askers, and skips a young answer", async () => {
    const load = vi.fn(async () => [1]);
    const c = cell(load);
    await Promise.all([c.refresh(), c.refresh()]);
    await c.refresh({ maxAge: 1000 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("doesn't let a slow answer undo a change made meanwhile", async () => {
    const answers: ((v: string[]) => void)[] = [];
    const c = cell(() => new Promise<string[]>((r) => answers.push(r)));
    const asked = c.refresh();
    c.set(["mine"]);
    answers[0](["old"]);
    await vi.waitFor(() => expect(answers).toHaveLength(2)); // asked again
    expect(c.get().data).toEqual(["mine"]);
    answers[1](["mine", "new"]);
    await asked;
    expect(c.get().data).toEqual(["mine", "new"]);
  });

  it("keeps what it had when the agent doesn't answer", async () => {
    let down = false;
    const c = cell(async () => {
      if (down) throw new Error("down");
      return ["x"];
    });
    await c.refresh();
    down = true;
    await expect(c.refresh()).rejects.toThrow("down");
    expect(c.get()).toMatchObject({ data: ["x"], error: expect.any(Error) });
  });

  it("compares by content", () => {
    expect(same({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(same({ a: undefined }, {})).toBe(false);
    expect(reuse({ a: 1 }, { a: 2 })).toEqual({ a: 2 });
  });
});
