import { beforeEach, expect, it, vi } from "vitest";

let box: typeof import("./unsent");

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  box = await import("./unsent");
});

it("keeps what's typed in each chat apart", () => {
  box.writeUnsent("a", "أول");
  box.writeUnsent("b", "ثاني");
  expect([box.readUnsent("a"), box.readUnsent("b"), box.readUnsent("c")]).toEqual(["أول", "ثاني", ""]);
});

it("adds under what's there, and moves along when a new chat gets its id", () => {
  box.writeUnsent("new", "نص  \n");
  box.addUnsent("new", "اقتباس");
  expect(box.readUnsent("new")).toBe("نص\nاقتباس");
  box.moveUnsent("new", "id1");
  expect(box.readUnsent("new")).toBe("");
  expect(box.readUnsent("id1")).toBe("نص\nاقتباس");
});

it("is still there after a restart, the newest sixty of them", async () => {
  for (let i = 0; i < 70; i++) box.writeUnsent(`c${i}`, `t${i}`);
  window.dispatchEvent(new Event("pagehide"));
  vi.resetModules();
  const again = await import("./unsent");
  expect(again.readUnsent("c69")).toBe("t69");
  expect(again.readUnsent("c5")).toBe("");
});

it("starts empty when what was saved can't be read", async () => {
  localStorage.setItem("rafiq-chat-drafts", "{broken");
  vi.resetModules();
  expect((await import("./unsent")).readUnsent("a")).toBe("");
});
