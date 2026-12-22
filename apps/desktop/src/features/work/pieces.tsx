/** Small shared bits of the inbox: status vocabulary, date helpers, chips, and the row. */

import { memo } from "react";
import { motion } from "motion/react";
import type { TrackerIssue } from "../../lib/types";
import { listItem } from "../../lib/motion";
import { parseUtc } from "../../lib/time";
import { BrandMark } from "../../components/BrandMark";
import { CheckIcon, ClockIcon } from "../../components/Icons";
import { dueLabel, isOverdue } from "./arrange";

import { intlLocale, t } from "../../i18n";
export const CATEGORY_COLOR: Record<string, string> = {
  todo: "var(--color-ink-muted)",
  in_progress: "var(--color-ink)",
  done: "var(--color-success)",
};

export function issueId(issue: TrackerIssue): string {
  return `${issue.integration_id}::${issue.key}`;
}

export function dateLabel(value: string | null): string | null {
  if (!value) return null;
  const date = parseUtc(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(intlLocale(), { year: "numeric", month: "short", day: "numeric" });
}

/** One line in the list: what it is, and where it's from. */
export const IssueRow = memo(function IssueRow({ issue, active, checked, selecting, dated, onOpen, onToggle }: { issue: TrackerIssue; active: boolean; checked: boolean; /** Something is ticked: every row shows its box, not just the hovered one. */ selecting: boolean; /** Says when it's due: the list isn't in that order already. */ dated: boolean; onOpen: (issue: TrackerIssue) => void; onToggle: (id: string) => void }) {
  const id = issueId(issue);
  const due = dated ? dueLabel(issue.due_date) : null;
  return (
    <li className="job" data-active={active} data-selecting={selecting || checked} data-id={id}>
      <button type="button" className="job-open" aria-current={active || undefined} onClick={() => onOpen(issue)}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" style={issue.status_category === "done" ? { textDecoration: "line-through", opacity: 0.7 } : undefined}>
            <bdi>{issue.title}</bdi>
          </span>
          <span className="job-sub">
            <bdi className="font-mono">{issue.key}</bdi>
            {issue.project && (
              <>
                {" · "}
                <bdi>{issue.project}</bdi>
              </>
            )}
          </span>
        </span>
        {due && (
          <span className="shrink-0 text-[12px]" style={{ color: isOverdue(issue) ? "var(--color-danger)" : "var(--color-ink-muted)" }}>
            {due}
          </span>
        )}
      </button>
      <span className="job-mark" aria-hidden>
        <BrandMark provider={issue.provider} className="h-4 w-4" />
      </span>
      <button type="button" role="checkbox" className="job-tick" aria-checked={checked} aria-label={t("حدّد {0}", { 0: issue.key })} onClick={() => onToggle(id)}>
        <i>{checked && <CheckIcon />}</i>
      </button>
    </li>
  );
});

/** A card on the board: the same facts as a row, stacked. Drag it to another column. */
export function IssueCard({
  issue,
  active,
  onOpen,
  onDragStart,
}: {
  issue: TrackerIssue;
  active: boolean;
  onOpen: () => void;
  onDragStart: (event: React.DragEvent) => void;
}) {
  const overdue = isOverdue(issue);
  return (
    <motion.div layout="position" variants={listItem}>
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={onDragStart}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        className="cursor-grab rounded-xl px-3 py-2.5 text-start shadow-sm transition-colors active:cursor-grabbing"
        style={{ background: active ? "var(--color-surface-2)" : "var(--color-surface)", outline: active ? "1.5px solid var(--color-ink)" : undefined }}
      >
        <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          <BrandMark provider={issue.provider} className="h-3 w-3" />
          <span className="font-mono" dir="ltr">{issue.key}</span>
          {issue.priority && <span>· {issue.priority}</span>}
        </span>
        <span className="mt-1 line-clamp-3 block text-sm" dir="auto">
          {issue.title}
        </span>
        {(issue.due_date || issue.assignee) && (
          <span className="mt-1.5 flex items-center gap-2 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            {issue.due_date && (
              <span className="flex items-center gap-1" style={{ color: overdue ? "var(--color-danger)" : undefined }}>
                <ClockIcon className="h-3 w-3" />
                {dateLabel(issue.due_date)}
              </span>
            )}
            {issue.assignee && <span className="truncate">{issue.assignee}</span>}
          </span>
        )}
      </div>
    </motion.div>
  );
}
