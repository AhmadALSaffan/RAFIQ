import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBatches } from "./batches";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let near: () => void = () => undefined;
let now: ReturnType<typeof useBatches<HTMLDivElement>>;

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(seen: (e: { isIntersecting: boolean }[]) => void) {
        near = () => seen([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function List({ total, filter }: { total: number; filter: string }) {
  now = useBatches(total, { size: 10, key: filter });
  return <div ref={now.end} />;
}

it("grows as the end comes near, reaches a far row, and starts over with another filter", () => {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<List total={100} filter="a" />));
  expect(now.limit).toBe(10);
  act(() => near());
  expect(now.limit).toBe(20);
  act(() => now.reach(55));
  expect(now.limit).toBe(65);
  act(() => now.reach(3));
  expect(now.limit).toBe(65);
  act(() => root.render(<List total={100} filter="b" />));
  expect(now.limit).toBe(10);
});
