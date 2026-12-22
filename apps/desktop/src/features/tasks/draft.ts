/** What's in the tasks box: one request, that starts now, at an hour, or when something happens. */

import type { EventKind, Schedule, ScheduleInput, TaskMode } from "../../lib/types";
import { nameOf } from "../home/makes";
import { isEvent } from "./when";
import { t } from "../../i18n";

export type When = "now" | "time" | "event";
export type TimeKind = "interval" | "daily" | "weekly";

export interface TaskDraft {
  when: When;
  text: string;
  title: string;
  /** Empty until one is picked here. */
  modelId: string;
  /** Undefined until one is picked here (null: none, on purpose). */
  folder?: string | null;
  mode: TaskMode;
  time: TimeKind;
  minutes: number;
  at: string;
  /** 0 = Monday, as the agent counts. */
  days: number[];
  event: EventKind;
  watch: string;
  filter: string;
  /** The schedule being changed, instead of a new one. */
  editing: Pick<Schedule, "id" | "title" | "enabled"> | null;
}

/** What an event watches before anything is chosen. */
export function watched(event: EventKind): Pick<TaskDraft, "event" | "watch" | "filter"> {
  return { event, watch: event === "folder" ? "~/Downloads" : "", filter: event === "clipboard" ? "any" : "" };
}

export const blankDraft = (now = new Date()): TaskDraft => ({
  when: "now",
  text: "",
  title: "",
  modelId: "",
  folder: undefined,
  mode: "auto",
  time: "daily",
  minutes: 60,
  at: "09:00",
  days: [(now.getDay() + 6) % 7],
  ...watched("folder"),
  editing: null,
});

/** A schedule, back in the box. */
export function draftOf(s: Schedule): TaskDraft {
  const event = isEvent(s.kind);
  return {
    ...blankDraft(),
    when: event ? "event" : "time",
    text: s.prompt,
    title: s.title,
    modelId: s.model_id,
    folder: s.working_dir,
    ...(isEvent(s.kind) ? { event: s.kind, watch: s.watch ?? "", filter: s.watch_filter || (s.kind === "clipboard" ? "any" : "") } : { time: s.kind as TimeKind }),
    minutes: s.every_minutes ?? 60,
    at: s.at_time ?? "09:00",
    ...(s.weekdays?.length ? { days: s.weekdays } : {}),
    editing: { id: s.id, title: s.title, enabled: s.enabled },
  };
}

export function scheduleOf(d: TaskDraft, modelId: string, folder: string | null): ScheduleInput {
  const event = d.when === "event";
  return {
    title: d.title.trim() || nameOf(d.text),
    prompt: d.text.trim(),
    model_id: modelId,
    working_dir: folder,
    kind: event ? d.event : d.time,
    every_minutes: Math.max(5, d.minutes || 60),
    at_time: d.at || "09:00",
    weekdays: d.days,
    watch: event && d.event !== "clipboard" ? d.watch.trim() : null,
    watch_filter: event && d.event !== "app" ? d.filter.trim() : null,
    enabled: d.editing?.enabled ?? true,
  };
}

/** Why it can't start yet, or null. */
export function missing(d: TaskDraft): string | null {
  if (d.when === "time" && d.time === "weekly" && !d.days.length) return t("اختار يوم واحد عالأقل");
  if (d.when !== "event" || d.event === "clipboard" || d.watch.trim()) return null;
  return d.event === "folder" ? t("اختار المجلد اللي براقبه") : t("اكتب اسم البرنامج");
}

/** Jobs that wait for something to happen: one press fills the box. */
export function eventIdeas(): { label: string; draft: Partial<TaskDraft> }[] {
  return [
    {
      label: t("رتّب التنزيلات"),
      draft: { ...watched("folder"), title: t("رتّب التنزيلات"), text: t("انقل كل ملف جديد للمجلد المناسب جوّا التنزيلات حسب نوعه (صور، مستندات، برامج، مضغوط…). ما تحذف شي.") },
    },
    {
      label: t("ترجم اللي بنسخه"),
      draft: { ...watched("clipboard"), filter: "latin", title: t("ترجمة المنسوخ"), text: t("ترجم النص المنسوخ للعربي بشكل طبيعي. اكتب الترجمة بس، وبتطلعلي بالإشعار.") },
    },
    {
      label: t("ذكّرني لما أفتح Excel"),
      draft: { ...watched("app"), watch: "excel", title: t("تذكير Excel"), text: t("اكتبلي تذكير قصير إنه لازم أخلّص التقرير الأسبوعي.") },
    },
  ];
}
