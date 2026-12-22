import { describe, expect, it } from "vitest";
import { greeting, skyAt, todayStats } from "./today";

const at = (h: number, m = 0) => new Date(2026, 11, 22, h, m);

describe("home's day", () => {
  it("puts the sun highest at noon and the moon at midnight", () => {
    expect(skyAt(at(12))).toEqual({ night: false, x: 0, y: 58 });
    expect(skyAt(at(0))).toEqual({ night: true, x: 0, y: 58 });
    expect(skyAt(at(6))).toMatchObject({ night: false, y: 0 });
    expect(skyAt(at(18))).toMatchObject({ night: true, y: 0 });
    expect(skyAt(at(8)).x).toBeLessThan(skyAt(at(16)).x);
  });

  it("greets by the hour, and two at night isn't the morning", () => {
    expect(greeting(at(9))).toBe("صباح الخير.");
    expect(greeting(at(14))).toBe("نهارك سعيد.");
    expect(greeting(at(20))).toBe("مسا الخير.");
    expect(greeting(at(2))).toBe("مسا الخير.");
  });

  it("counts only what started today", () => {
    const iso = (d: Date) => d.toISOString().replace("Z", "");
    const stats = todayStats(
      [
        { status: "completed", created_at: iso(at(8)) },
        { status: "failed", created_at: iso(at(9)) },
        { status: "running", created_at: iso(at(10)) },
        { status: "completed", created_at: iso(new Date(2026, 11, 21, 23)) },
      ],
      at(11),
    );
    expect(stats).toEqual({ count: 3, done: 1, failed: 1, running: 1, stopped: 0 });
  });
});
