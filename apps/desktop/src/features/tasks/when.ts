/** When a schedule runs, in words. */

import type { EventKind, Schedule, ScheduleKind } from "../../lib/types";
import { intlLocale, t } from "../../i18n";

/** Short day names, Monday first — the agent counts from Monday. */
export function weekdayNames(style: "short" | "long" = "short"): string[] {
  const monday = new Date(2024, 0, 1); // a Monday
  const format = new Intl.DateTimeFormat(intlLocale(), { weekday: style });
  return Array.from({ length: 7 }, (_, i) => format.format(new Date(monday.getTime() + i * 86_400_000)));
}

export const EVENT_KINDS: EventKind[] = ["folder", "clipboard", "app"];

export function isEvent(kind: ScheduleKind): kind is EventKind {
  return (EVENT_KINDS as string[]).includes(kind);
}

export function clipFilterLabel(filter: string | null | undefined): string {
  return filter === "latin" ? t("نص إنجليزي أو لاتيني") : filter === "arabic" ? t("نص عربي") : filter === "link" ? t("رابط") : t("أي نص");
}

export function describeSchedule(s: Pick<Schedule, "kind" | "every_minutes" | "at_time" | "weekdays" | "watch" | "watch_filter">): string {
  if (s.kind === "folder") {
    const folder = (s.watch ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
    return s.watch_filter ? t("لما يجي {0} لـ {1}", { 0: s.watch_filter, 1: folder }) : t("لما يجي ملف جديد لـ {0}", { 0: folder });
  }
  if (s.kind === "clipboard") return t("لما تنسخ {0}", { 0: clipFilterLabel(s.watch_filter) });
  if (s.kind === "app") return t("لما ينفتح {0}", { 0: s.watch ?? "" });
  if (s.kind === "interval") {
    const minutes = s.every_minutes ?? 60;
    return minutes % 60 === 0 ? t("كل {0} ساعة", { 0: minutes / 60 }) : t("كل {0} دقيقة", { 0: minutes });
  }
  if (s.kind === "daily") return t("كل يوم الساعة {0}", { 0: s.at_time ?? "" });
  const names = weekdayNames();
  const days = (s.weekdays ?? []).map((d) => names[d]).join(t("، "));
  return t("{0} الساعة {1}", { 0: days, 1: s.at_time ?? "" });
}
