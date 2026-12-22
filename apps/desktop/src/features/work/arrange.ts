/** How the list is laid out: by when things are due (the usual way), or by one of the other
 *  facts a tracker gives. */

import type { TrackerIssue } from "../../lib/types";
import { parseUtc } from "../../lib/time";
import { intlLocale, t } from "../../i18n";

export const CATEGORY_LABEL: Record<string, string> = {
  todo: t("لسا ما بلّشت"),
  in_progress: t("شغّال عليها"),
  done: t("مكتملة"),
};

export type Arrange = "due" | "priority" | "updated" | "project" | "status" | "provider";
export const ARRANGE: { id: Arrange; label: string }[] = [
  { id: "due", label: t("الموعد") },
  { id: "priority", label: t("الأهمية") },
  { id: "updated", label: t("آخر تحديث") },
  { id: "project", label: t("المشروع") },
  { id: "status", label: t("الحالة") },
  { id: "provider", label: t("المنصّة") },
];

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Days from today to its date: 0 today, negative once it has passed. A date with no time in
 *  it is that day wherever the user is. */
export function daysLeft(due: string | null, now = new Date()): number | null {
  if (!due) return null;
  const bare = /^(\d{4})-(\d\d)-(\d\d)$/.exec(due);
  const date = bare ? new Date(+bare[1], +bare[2] - 1, +bare[3]) : parseUtc(due);
  if (Number.isNaN(date.getTime())) return null;
  return Math.round((midnight(date) - midnight(now)) / 86_400_000);
}

/** Past due and not finished — the one thing worth colouring red in a list. */
export function isOverdue(issue: TrackerIssue): boolean {
  const days = daysLeft(issue.due_date);
  return days !== null && days < 0 && issue.status_category !== "done";
}

const near = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
const far = new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" });

/** "اليوم", "خلال 3 أيام", "12 يناير". */
export function dueLabel(due: string | null): string | null {
  const days = daysLeft(due);
  if (days === null) return null;
  if (Math.abs(days) <= 7) return near.format(days, "day");
  return far.format(new Date(Date.now() + days * 86_400_000));
}

/** Trackers name priorities differently; this is the order a person actually means. */
const PRIORITY_RANK: [RegExp, number][] = [
  [/(highest|urgent|blocker|critical|عاجل)/i, 0],
  [/(lowest|أدنى)/i, 4],
  [/(high|عالي)/i, 1],
  [/(medium|normal|متوسط)/i, 2],
  [/(low|منخفض)/i, 3],
];
export const priorityRank = (priority: string | null) => PRIORITY_RANK.find(([pattern]) => pattern.test(priority ?? ""))?.[1] ?? 2.5;

export interface IssueGroup {
  id: string;
  /** Nothing over a list that's one run. */
  label: string | null;
  late?: boolean;
  items: TrackerIssue[];
}

function dueGroup(issue: TrackerIssue, now: Date): [string, string] {
  const days = daysLeft(issue.due_date, now);
  if (days === null) return ["later", t("بعدين")];
  if (days < 0) return issue.status_category === "done" ? ["later", t("بعدين")] : ["late", t("متأخرة")];
  if (days === 0) return ["today", t("اليوم")];
  return days <= 7 ? ["week", t("هالأسبوع")] : ["later", t("بعدين")];
}

export function arrangeIssues(issues: TrackerIssue[], by: Arrange, now = new Date()): IssueGroup[] {
  const updated = (i: TrackerIssue) => (i.updated_at ? parseUtc(i.updated_at).getTime() : 0);
  const due = (i: TrackerIssue) => daysLeft(i.due_date, now) ?? Infinity;
  const newest = (a: TrackerIssue, b: TrackerIssue) => updated(b) - updated(a);
  // Two without a date are equal: Infinity - Infinity is not a number.
  const soonest = (a: TrackerIssue, b: TrackerIssue) => (due(a) === due(b) ? newest(a, b) : due(a) - due(b));
  const sorted = [...issues].sort(by === "updated" ? newest : by === "priority" ? (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || soonest(a, b) : soonest);
  if (by === "updated" || by === "priority") return sorted.length ? [{ id: "all", label: null, items: sorted }] : [];

  const groups = new Map<string, IssueGroup>();
  for (const issue of sorted) {
    const [id, label] =
      by === "due"
        ? dueGroup(issue, now)
        : by === "provider"
          ? [issue.integration_id, issue.integration_name]
          : by === "project"
            ? [issue.project ?? "", issue.project || t("بدون مشروع")]
            : [issue.status_category ?? issue.status, CATEGORY_LABEL[issue.status_category ?? ""] ?? (issue.status || t("غير محدد"))];
    const group = groups.get(id) ?? { id, label, late: id === "late" && by === "due", items: [] };
    group.items.push(issue);
    groups.set(id, group);
  }
  return [...groups.values()];
}
