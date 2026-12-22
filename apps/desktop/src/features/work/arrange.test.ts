import { describe, expect, it } from "vitest";
import type { TrackerIssue } from "../../lib/types";
import { arrangeIssues, daysLeft } from "./arrange";

const now = new Date(2026, 2, 10, 15);
const issue = (key: string, over: Partial<TrackerIssue> = {}) => ({ key, integration_id: "a", integration_name: "Jira", status: "To Do", status_category: "todo", project: null, priority: null, due_date: null, updated_at: "2026-03-01T00:00:00", ...over }) as TrackerIssue;
const shape = (list: TrackerIssue[], by: Parameters<typeof arrangeIssues>[1]) => arrangeIssues(list, by, now).map((g) => [g.id, g.items.map((i) => i.key).join()]);

describe("arranging my work", () => {
  it("counts whole days, so what's due today isn't late", () => {
    expect(daysLeft("2026-03-10", now)).toBe(0);
    expect(daysLeft("2026-03-09", now)).toBe(-1);
    expect(daysLeft("2026-03-12", now)).toBe(2);
    expect(daysLeft(null, now)).toBeNull();
    expect(daysLeft("soon", now)).toBeNull();
  });

  it("puts what's late first, then today, this week and the rest", () => {
    const list = [issue("none"), issue("far", { due_date: "2026-05-01" }), issue("week", { due_date: "2026-03-13" }), issue("today", { due_date: "2026-03-10" }), issue("late", { due_date: "2026-03-01" })];
    expect(shape(list, "due")).toEqual([["late", "late"], ["today", "today"], ["week", "week"], ["later", "far,none"]]);
  });

  it("doesn't call a finished one late", () => {
    expect(shape([issue("x", { due_date: "2026-03-01", status_category: "done" })], "due")).toEqual([["later", "x"]]);
  });

  it("sorts by importance across the trackers' names for it", () => {
    const list = [issue("low", { priority: "Lowest" }), issue("mid", { priority: "Normal" }), issue("top", { priority: "Urgent" }), issue("high", { priority: "High" })];
    expect(shape(list, "priority")).toEqual([["all", "top,high,mid,low"]]);
  });

  it("groups by tracker account and has nothing for an empty list", () => {
    expect(shape([issue("1"), issue("2", { integration_id: "b" }), issue("3")], "provider")).toEqual([["a", "1,3"], ["b", "2"]]);
    expect(shape([], "updated")).toEqual([]);
  });
});
