import { expect, it } from "vitest";
import { chatsThatFit } from "./split";

it("shows as many chats as stay readable, one at least and four at most", () => {
  expect([200, 639, 640, 1000, 1280, 4000].map(chatsThatFit)).toEqual([1, 1, 2, 3, 4, 4]);
});
