import { describe, expect, it } from "vitest";
import { FIRST_CHOICES, lengthOf, nameOf, scheduleFor, secondsIn } from "./makes";

describe("what the home box starts", () => {
  it("reads a video's length from the words, in any of the app's languages", () => {
    expect(secondsIn("قصة مسبار فويجر بـ 30 ثانية")).toBe(30);
    expect(secondsIn("إعلان مدته ٤٥ ثانية")).toBe(45);
    expect(secondsIn("a 2 minute explainer")).toBe(120);
    expect(secondsIn("ролик на 15 секунд")).toBe(15);
    expect(secondsIn("إعلان لتطبيق جديد فيه 3 لقطات")).toBe(12);
    expect(secondsIn("500 minutes")).toBe(600);
  });

  it("writes a length as a player does", () => {
    expect(lengthOf(74.4)).toBe("1:14");
    expect(lengthOf(8)).toBe("0:08");
  });

  it("names a thing by its first line, cut at a word", () => {
    expect(nameOf("تقرير قصير\nوتفاصيل")).toBe("تقرير قصير");
    const long = nameOf("one two three four five six seven eight nine ten eleven twelve");
    expect(long.length).toBeLessThanOrEqual(49);
    expect(long.endsWith("…")).toBe(true);
    expect(nameOf("x".repeat(80))).toHaveLength(49);
  });

  it("turns the choices into a schedule", () => {
    const monday = FIRST_CHOICES(new Date(2024, 0, 1));
    expect(monday.weekday).toBe(0);
    expect(FIRST_CHOICES(new Date(2024, 0, 7)).weekday).toBe(6);
    const weekly = scheduleFor(" لخّص الأخبار ", "m", null, { ...monday, every: "week", at: "20:30", weekday: 3 });
    expect(weekly).toMatchObject({ kind: "weekly", at_time: "20:30", weekdays: [3], prompt: "لخّص الأخبار", title: "لخّص الأخبار" });
    expect(scheduleFor("x", "m", null, { ...monday, every: "hour" })).toMatchObject({ kind: "interval", every_minutes: 60 });
  });
});
