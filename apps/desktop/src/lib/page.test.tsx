import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page } from "./page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("opens at once when it was fetched before, and fetches only once", async () => {
  const load = vi.fn(async () => () => <b>here</b>);
  const Page = page(load, "wait");
  await Page.preload();
  const at = document.createElement("div");
  act(() => createRoot(at).render(<Page />));
  expect(at.textContent).toBe("here");
  await Page.preload();
  expect(load).toHaveBeenCalledTimes(1);
});

it("tries again after a fetch that failed", async () => {
  const load = vi.fn<() => Promise<() => null>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(() => null);
  const Page = page(load);
  await expect(Page.preload()).rejects.toThrow("offline");
  await expect(Page.preload()).resolves.toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
});
