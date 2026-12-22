import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { steady } from "./steady";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("hands events over in groups, in order", () => {
  const seen: number[][] = [];
  const events = steady<number>((list) => seen.push(list), 50);
  events.push(1);
  events.push(2);
  expect(seen).toEqual([]);
  vi.advanceTimersByTime(50);
  events.push(3);
  vi.advanceTimersByTime(50);
  expect(seen).toEqual([[1, 2], [3]]);
});

it("gives what's left when the stream ends, once", () => {
  const seen: string[][] = [];
  const events = steady<string>((list) => seen.push(list));
  events.push("last");
  events.flush();
  events.flush();
  vi.runAllTimers();
  expect(seen).toEqual([["last"]]);
});
