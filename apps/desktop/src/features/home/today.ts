/** What the hour and the day look like, for Home. */

import type { TaskSummary } from "../../lib/types";
import { parseUtc } from "../../lib/time";
import { t } from "../../i18n";

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h >= 4 && h < 12 ? t("صباح الخير.") : h >= 12 && h < 18 ? t("نهارك سعيد.") : t("مسا الخير.");
}

/** The sun from six to six and the moon after it: how far along the sky (x) and how high (y), in pixels. */
export function skyAt(now: Date): { night: boolean; x: number; y: number } {
  const hours = now.getHours() + now.getMinutes() / 60;
  const night = hours < 6 || hours >= 18;
  const along = ((hours + 18) % 12) / 12;
  return { night, x: Math.round((along - 0.5) * 84), y: Math.round(Math.sin(along * Math.PI) * 58) };
}

/** Tasks started today (local time), and where they stand. */
export function todayStats(tasks: Pick<TaskSummary, "status" | "created_at">[], now = new Date()): { count: number; done: number; failed: number; running: number; stopped: number } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const today = tasks.filter((x) => parseUtc(x.created_at).getTime() >= start);
  const having = (...statuses: string[]) => today.filter((x) => statuses.includes(x.status)).length;
  return { count: today.length, done: having("completed"), failed: having("failed"), running: having("running", "pending", "queued"), stopped: having("cancelled") };
}
