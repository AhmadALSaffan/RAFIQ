import { describe, expect, it } from "vitest";
import type { Schedule } from "../../lib/types";
import { blankDraft, draftOf, missing, scheduleOf, watched } from "./draft";

const saved = (patch: Partial<Schedule>): Schedule => ({
  id: "s1",
  title: "ملخص",
  prompt: "لخّصلي",
  model_id: "m1",
  working_dir: null,
  kind: "weekly",
  every_minutes: 60,
  at_time: "18:30",
  weekdays: [0, 3],
  watch: null,
  watch_filter: null,
  enabled: false,
  next_run_at: null,
  last_run_at: null,
  last_task_id: null,
  created_at: "2026-01-01T00:00:00Z",
  ...patch,
});

describe("the tasks box", () => {
  it("gives a schedule back as it was, still off", () => {
    const back = scheduleOf(draftOf(saved({})), "m1", null);
    expect(back).toMatchObject({ title: "ملخص", prompt: "لخّصلي", kind: "weekly", at_time: "18:30", weekdays: [0, 3], enabled: false });
  });

  it("keeps what an event watches", () => {
    const draft = draftOf(saved({ kind: "folder", watch: "C:/Down", watch_filter: "*.pdf" }));
    expect(draft.when).toBe("event");
    expect(scheduleOf(draft, "m1", null)).toMatchObject({ kind: "folder", watch: "C:/Down", watch_filter: "*.pdf" });
  });

  it("doesn't send a folder left over from another event", () => {
    const draft = { ...blankDraft(), when: "event" as const, text: "ترجم", ...watched("clipboard") };
    expect(scheduleOf(draft, "m1", null)).toMatchObject({ kind: "clipboard", watch: null, watch_filter: "any" });
  });

  it("names itself after the first line, and never runs more often than each 5 minutes", () => {
    const draft = { ...blankDraft(), when: "time" as const, time: "interval" as const, minutes: 1, text: "افحص الموقع\nوخبرني" };
    expect(scheduleOf(draft, "m1", null)).toMatchObject({ title: "افحص الموقع", every_minutes: 5 });
  });

  it("says what's missing", () => {
    expect(missing(blankDraft())).toBeNull();
    expect(missing({ ...blankDraft(), when: "time", time: "weekly", days: [] })).not.toBeNull();
    expect(missing({ ...blankDraft(), when: "event", ...watched("app") })).not.toBeNull();
    expect(missing({ ...blankDraft(), when: "event", ...watched("folder") })).toBeNull();
  });
});
