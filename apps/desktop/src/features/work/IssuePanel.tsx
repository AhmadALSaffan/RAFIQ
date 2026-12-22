/**
 * Everything one issue knows, and everything you can do to it. What it's about comes first,
 * then what people said; the rest (its facts, code, files and history) opens under them.
 * The status control is the real one — it lists the states the tracker actually allows.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ActionMenu } from "../../components/PlusMenu";
import {
  commentOnIssue,
  completeIssue,
  deleteIssueComment,
  editIssueComment,
  getIssue,
  listIssueStatuses,
  setIssueStatus,
  updateIssue,
} from "../../lib/api";
import type { IntegrationAccount, IssueComment, StatusOption, TaskMode, TrackerIssue, TrackerIssueDetail } from "../../lib/types";
import { queueChatMessage } from "../../lib/handoff";
import { useNavigate } from "react-router-dom";
import { IssueHistory, IssueWork } from "./IssueWork";
import { listContainer, listItem } from "../../lib/motion";
import { openExternal } from "../../lib/links";
import { notify } from "../../lib/toast";
import { timeAgo } from "../../lib/time";
import { fieldDir } from "../../lib/bidi";
import { BrandMark } from "../../components/BrandMark";
import { Markdown } from "../../components/Markdown";
import {
  ChatIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  DotsIcon,
  ExternalIcon,
  PencilIcon,
  PlayIcon,
  SpinnerIcon,
  SubtaskIcon,
  TrashIcon,
  WandIcon,
} from "../../components/Icons";
import { Button, DrawnCheck, Reveal } from "../../components/ui";
import { ActionProgress, CompletionSweep } from "../../components/Feedback";
import { dueLabel, isOverdue } from "./arrange";
import { CATEGORY_COLOR, dateLabel } from "./pieces";

import { t } from "../../i18n";
import { Skeleton } from "../../components/easy/skeleton";
import { AutoTextarea } from "../../components/AutoTextarea";
type Busy = "comment" | "status" | "complete" | "task" | null;

/** The last ones opened, so going back to one shows it whole at once. */
const seen = new Map<string, TrackerIssueDetail>();
function remember(id: string, detail: TrackerIssueDetail) {
  seen.delete(id);
  seen.set(id, detail);
  if (seen.size > 30) seen.delete(seen.keys().next().value as string);
}

export function IssuePanel({
  summary,
  account,
  onClose,
  onChanged,
  onDone,
  onDiscuss,
  onRunTask,
  onAddSubtask,
}: {
  summary: TrackerIssue;
  account?: IntegrationAccount;
  /** Back to the list, where the two don't fit side by side. */
  onClose: () => void;
  onChanged: (issue: TrackerIssue) => void;
  /** It was finished from here. */
  onDone: () => void;
  onDiscuss: (issue: TrackerIssue) => void;
  onRunTask: (issue: TrackerIssue, mode: TaskMode) => Promise<void>;
  onAddSubtask: (issue: TrackerIssue) => void;
}) {
  const navigate = useNavigate();
  const id = `${summary.integration_id}::${summary.key}`;
  const readOnly = account?.settings.read_only ?? false;
  const can = (what: "update" | "comment_edit" | "create") => !!account && !readOnly && account.capabilities.includes(what);
  const [editing, setEditing] = useState<"title" | "description" | null>(null);
  const [draft, setDraft] = useState("");
  const [detail, setDetail] = useState<TrackerIssueDetail | null>(() => seen.get(id) ?? null);
  const [statuses, setStatuses] = useState<StatusOption[]>([]);
  const [more, setMore] = useState<"facts" | "work" | "history" | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [done, setDone] = useState(false); // drives the one-shot completion animation
  const [error, setError] = useState<string | null>(null);
  const writing = useRef<HTMLTextAreaElement>(null);
  const issue = detail ?? summary;

  const reload = useCallback(async () => {
    const fresh = await getIssue(summary.integration_id, summary.key);
    remember(id, fresh);
    setDetail(fresh);
    onChanged(fresh);
    return fresh;
  }, [id, summary.integration_id, summary.key, onChanged]);

  useEffect(() => {
    let alive = true;
    // Going down the list with the keyboard passes over many: only the one stopped at is asked for.
    const timer = setTimeout(() => {
      getIssue(summary.integration_id, summary.key)
        .then((d) => {
          remember(id, d);
          if (alive) setDetail(d);
        })
        .catch((err) => alive && setError(err instanceof Error ? err.message : t("ما قدرت أجيب التفاصيل")));
      // The status list is a second call: it's useful, but the panel shouldn't wait for it.
      listIssueStatuses(summary.integration_id, summary.key)
        .then((list) => alive && setStatuses(list))
        .catch(() => undefined);
    }, 140);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, summary.integration_id, summary.key]);

  async function run(kind: Exclude<Busy, null>, work: () => Promise<string | void>) {
    setBusy(kind);
    setError(null);
    try {
      const message = await work();
      if (message) notify({ type: "success", title: message });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ما قدرت أكمّل العملية"));
    } finally {
      setBusy(null);
    }
  }

  const postComment = () =>
    run("comment", async () => {
      const body = comment.trim();
      if (!body) return;
      await commentOnIssue(issue.integration_id, issue.key, body);
      setComment("");
      await reload();
    });

  const finished = () => {
    setDone(true);
    onDone();
  };
  const changeStatus = (option: StatusOption) =>
    run("status", async () => {
      const result = await setIssueStatus(issue.integration_id, issue.key, option.id, comment.trim() || undefined);
      setComment("");
      await reload();
      if (option.category === "done") finished();
      return t("صارت «{0}»", { 0: result.status });
    });

  const markDone = () =>
    run("complete", async () => {
      const result = await completeIssue(issue.integration_id, issue.key, comment.trim() || undefined);
      setComment("");
      await reload();
      finished();
      return t("صارت «{0}»", { 0: result.status });
    });

  function startEdit(field: "title" | "description") {
    setDraft(field === "title" ? issue.title : (issue.description ?? ""));
    setEditing(field);
  }

  const saveField = (field: "title" | "description") => {
    const value = field === "title" ? draft.trim() : draft;
    setEditing(null);
    if ((field === "title" && (!value || value === issue.title)) || (field === "description" && value === (issue.description ?? ""))) return;
    void run("status", async () => {
      await updateIssue(issue.integration_id, issue.key, { [field]: value });
      await reload();
      return t("انحفظ");
    });
  };

  const start = (mode: TaskMode) => void run("task", () => onRunTask(issue, mode));
  const isDone = issue.status_category === "done";
  const due = dueLabel(issue.due_date);
  const linked = (detail?.dev.length ?? 0) + (detail?.tasks.length ?? 0) + (detail?.attachments.length ?? 0) + (detail?.subtasks.length ?? 0) + (detail?.links.length ?? 0);

  return (
    <>
      <ActionProgress active={busy !== null} />
      <CompletionSweep show={done} onDone={() => setDone(false)} />
      <div className="work-read">
        <button type="button" className="tap tap-text work-back" onClick={onClose}>
          <ChevronDownIcon className="h-3.5 w-3.5 ltr:rotate-90 rtl:-rotate-90" />
          {t("ارجع")}
        </button>
        {editing === "title" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveField("title");
            }}
          >
            <input
              className="input w-full text-[19px] font-semibold"
              dir="auto"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.stopPropagation();
                setEditing(null);
              }}
              onBlur={() => editing && saveField("title")}
            />
          </form>
        ) : (
          <h2 className="group text-[21px] font-bold leading-normal" style={{ textWrap: "balance" }}>
            <bdi>{issue.title}</bdi>
            {can("update") && <EditButton label={t("عدّل العنوان")} onClick={() => startEdit("title")} />}
          </h2>
        )}

        <div className="work-meta">
          {statuses.length > 0 && !readOnly ? (
            <ActionMenu
              title={t("غيّر الحالة")}
              label={t("الحالة: {0}", { 0: issue.status })}
              className="tap tap-m tap-text tap-field"
              disabled={busy !== null}
              trigger={
                <>
                  {busy === "status" && <SpinnerIcon className="h-3.5 w-3.5" />}
                  <bdi className="truncate">{issue.status}</bdi>
                  <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
                </>
              }
              items={statuses.map((option) => ({
                id: option.id,
                label: option.name,
                on: option.name === issue.status,
                icon: <i className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: CATEGORY_COLOR[option.category ?? "todo"] }} />,
                run: () => void changeStatus(option),
              }))}
            />
          ) : (
            <span className="work-state">
              <bdi>{issue.status}</bdi>
            </span>
          )}
          {due && (
            <span style={{ color: isOverdue(issue) ? "var(--color-danger)" : undefined }} title={dateLabel(issue.due_date) ?? undefined}>
              <ClockIcon />
              {due}
            </span>
          )}
          <button type="button" title={t("انسخ المفتاح")} onClick={() => void navigator.clipboard.writeText(issue.key).then(() => notify({ type: "success", title: t("انتسخ المفتاح") }))}>
            <BrandMark provider={issue.provider} className="h-3.5 w-3.5" />
            <bdi className="font-mono text-[12.5px]">{issue.key}</bdi>
          </button>
          {issue.project && <bdi>{issue.project}</bdi>}
          {issue.labels.map((label) => (
            <bdi key={label} className="work-label">
              {label}
            </bdi>
          ))}
        </div>

        {editing === "description" ? (
          <div className="flex flex-col gap-2">
            <AutoTextarea className="input min-h-48 text-sm" dir="auto" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="flex gap-1.5">
              <button type="button" className="tap tap-text tap-go" disabled={busy !== null} onClick={() => saveField("description")}>
                {t("احفظ")}
              </button>
              <button type="button" className="tap tap-text" onClick={() => setEditing(null)}>
                {t("إلغاء")}
              </button>
            </div>
          </div>
        ) : issue.description ? (
          <div className="group relative max-w-[70ch]">
            <Markdown text={issue.description} />
            {can("update") && (
              <span className="absolute end-0 top-0">
                <EditButton label={t("عدّل الوصف")} onClick={() => startEdit("description")} />
              </span>
            )}
          </div>
        ) : detail || error ? (
          <p className="group text-[13.5px]" style={{ color: "var(--color-ink-muted)" }}>
            {t("ما في وصف لهالمهمة.")}
            {can("update") && <EditButton label={t("عدّل الوصف")} onClick={() => startEdit("description")} />}
          </p>
        ) : (
          <div className="flex flex-col gap-2.5" aria-hidden>
            <Skeleton className="h-4 w-3/4 rounded" />
            <Skeleton className="h-4 w-full rounded" />
            <Skeleton className="h-4 w-2/3 rounded" />
          </div>
        )}

        {detail && (detail.comments.length > 0 || detail.comments_error || !readOnly) && (
          <section className="work-talk" aria-label={t("التعليقات")}>
            {(detail.comments.length > 0 || detail.comments_error) && (
              <Comments
                detail={detail}
                canEdit={can("comment_edit")}
                onEdit={async (c, body) => {
                  if (!c.id) return;
                  await editIssueComment(issue.integration_id, issue.key, c.id, body);
                  await reload();
                }}
                onDelete={async (c) => {
                  if (!c.id) return;
                  await deleteIssueComment(issue.integration_id, issue.key, c.id);
                  await reload();
                }}
              />
            )}
            {!readOnly && (
              <div className="work-say">
                <AutoTextarea
                  ref={writing}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    if (busy === null) void postComment();
                  }}
                  rows={1}
                  placeholder={t("اكتب تعليق")}
                  aria-label={t("اكتب تعليق")}
                  dir={fieldDir(comment)}
                />
                {comment.trim() && (
                  <button type="button" className="tap tap-m tap-text tap-go" disabled={busy !== null} onClick={() => void postComment()}>
                    {busy === "comment" && <SpinnerIcon className="h-3.5 w-3.5" />}
                    {t("علّق")}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        <div className="work-more">
          <More label={t("كل التفاصيل")} open={more === "facts"} onToggle={() => setMore((v) => (v === "facts" ? null : "facts"))}>
            <Facts issue={issue} />
          </More>
          <More label={t("الملفات والروابط")} count={linked} open={more === "work"} onToggle={() => setMore((v) => (v === "work" ? null : "work"))}>
            {detail ? <IssueWork detail={detail} account={account} onReload={reload} onAddSubtask={() => onAddSubtask(issue)} /> : <Skeleton className="h-24 rounded-lg" />}
          </More>
          <More label={t("اللي عمله رفيق عليها")} open={more === "history"} onToggle={() => setMore((v) => (v === "history" ? null : "history"))}>
            <IssueHistory integrationId={issue.integration_id} issueKey={issue.key} />
          </More>
        </div>
      </div>

      <footer className="work-foot">
        {error && (
          <p className="w-full text-[13px]" role="alert" style={{ color: "var(--color-danger)" }}>
            {error}
          </p>
        )}
        <button type="button" className="tap tap-text tap-go" disabled={busy !== null} onClick={() => start("auto")}>
          {busy === "task" ? <SpinnerIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4 rtl:rotate-180" />}
          {t("نفّذها")}
        </button>
        <button type="button" className="tap tap-text tap-field" disabled={busy !== null} onClick={() => start("plan")}>
          {t("خطة أولاً")}
        </button>
        <button type="button" className="tap tap-text tap-field work-wide" onClick={() => onDiscuss(issue)}>
          {t("ناقشها")}
        </button>
        <span className="flex-1" />
        {!readOnly && (
          <button type="button" className="tap tap-text" disabled={busy !== null || isDone} style={isDone ? { color: "var(--color-success)", opacity: 1 } : undefined} onClick={() => void markDone()}>
            {busy === "complete" ? <SpinnerIcon className="h-4 w-4" /> : <DrawnCheck className="h-4 w-4" />}
            {isDone ? t("مكتملة") : t("خلصت")}
          </button>
        )}
        <ActionMenu
          title={t("أكتر")}
          trigger={<DotsIcon className="h-[18px] w-[18px]" />}
          items={[
            { id: "discuss", label: t("ناقشها"), icon: <ChatIcon />, className: "work-tight", run: () => onDiscuss(issue) },
            ...(readOnly ? [] : [{ id: "say", label: t("اكتب تعليق"), icon: <PencilIcon />, run: () => requestAnimationFrame(() => writing.current?.focus()) }]),
            {
              id: "draw",
              label: t("صمّمها"),
              icon: <WandIcon />,
              run: () => {
                queueChatMessage(t("صمّملي الشاشة اللي بتوصفها المهمة #{0} ({1}) — اقرأها أول بـ issue_read.", { 0: issue.key, 1: issue.title }));
                navigate("/chat");
              },
            },
            ...(can("create") ? [{ id: "sub", label: t("مهمة فرعية"), icon: <SubtaskIcon />, run: () => onAddSubtask(issue) }] : []),
            { id: "copy", label: t("انسخ الرابط"), icon: <CopyIcon />, after: true as const, run: () => void navigator.clipboard.writeText(issue.url).then(() => notify({ type: "success", title: t("انتسخ الرابط") })) },
            { id: "open", label: t("افتحها بالمتصفح"), icon: <ExternalIcon />, run: () => void openExternal(issue.url) },
          ]}
        />
      </footer>
    </>
  );
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="tap tap-s ms-1 align-middle opacity-0 focus-visible:opacity-100 group-hover:opacity-100">
      <PencilIcon className="h-3.5 w-3.5" />
    </button>
  );
}

/** A part that's there when it's wanted: it loads only once opened. */
function More({ label, count, open, onToggle, children }: { label: string; count?: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section>
      <button type="button" className="work-more-head" aria-expanded={open} onClick={onToggle}>
        {label}
        {Boolean(count) && <span className="num">{count}</span>}
        <ChevronDownIcon className={`ms-auto h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <Reveal open={open}>
        <div className="pb-4 pt-1">{children}</div>
      </Reveal>
    </section>
  );
}

/** The labelled grid of everything the tracker knows. */
function Facts({ issue }: { issue: TrackerIssue }) {
  const overdue = isOverdue(issue);
  const rows: { label: string; value: React.ReactNode }[] = [];

  const add = (label: string, value: React.ReactNode) => value && rows.push({ label, value });

  add(t("النوع"), issue.issue_type);
  add(
    t("الأولوية"),
    issue.priority && (
      <span className="inline-flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: priorityColor(issue.priority) }} />
        {issue.priority}
      </span>
    ),
  );
  add(t("المشروع"), issue.project);
  add(t("مسندة لـ"), issue.assignee && <Person name={issue.assignee} />);
  add(t("منشئها"), issue.reporter && <Person name={issue.reporter} />);
  add(
    t("الاستحقاق"),
    issue.due_date && (
      <span className="inline-flex items-center gap-1.5" style={{ color: overdue ? "var(--color-danger)" : undefined }}>
        <ClockIcon className="h-3 w-3" />
        {dateLabel(issue.due_date)}
        {overdue && <span className="text-[10px]">{t("متأخرة")}</span>}
      </span>
    ),
  );
  add(t("التقدير"), issue.estimate);
  add(t("المهمة الأم"), issue.parent);
  add(t("الإصدار"), issue.milestone);
  add(t("أُنشئت"), issue.created_at && <span title={dateLabel(issue.created_at) ?? ""}>{timeAgo(issue.created_at)}</span>);
  add(t("آخر تحديث"), issue.updated_at && <span title={dateLabel(issue.updated_at) ?? ""}>{timeAgo(issue.updated_at)}</span>);
  add(t("الحساب"), issue.integration_name);

  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-5 gap-y-3 pb-3">
      {rows.map((row) => (
        <div
          key={row.label}
          className="min-w-0"
        >
          <dt className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            {row.label}
          </dt>
          <dd className="mt-0.5 truncate text-[13px]">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function priorityColor(priority: string): string {
  const p = priority.toLowerCase();
  if (/(highest|urgent|blocker|critical|عاجل)/.test(p)) return "var(--color-danger)";
  if (/(high|عالي)/.test(p)) return "var(--color-accent)";
  if (/(low|lowest|منخفض)/.test(p)) return "var(--color-ink-muted)";
  return "var(--color-accent)";
}

/** Initials keep the grid readable when a tracker has no avatars. */
function Person({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("");
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] text-[9px] font-medium"
        style={{ background: "var(--color-surface-2)", color: "var(--color-ink-muted)" }}
      >
        {initials}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

function Comments({
  detail,
  canEdit,
  onEdit,
  onDelete,
}: {
  detail: TrackerIssueDetail | null;
  canEdit: boolean;
  onEdit: (comment: IssueComment, body: string) => Promise<void>;
  onDelete: (comment: IssueComment) => Promise<void>;
}) {
  if (!detail) {
    return (
      <div className="flex flex-col gap-2">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>
    );
  }
  if (detail.comments_error) {
    return (
      <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
        {t("ما قدرت أجيب التعليقات:")} {detail.comments_error}
      </p>
    );
  }
  if (detail.comments.length === 0) {
    return (
      <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
        {t("ما في تعليقات بعد — اكتب أول وحدة من تحت.")}
      </p>
    );
  }
  return (
    <motion.ul variants={listContainer} initial="hidden" animate="show" className="flex flex-col gap-3">
      {detail.comments.map((c, i) => (
        <CommentItem key={c.id ?? i} comment={c} canEdit={canEdit && c.mine && !!c.id} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </motion.ul>
  );
}

function CommentItem({
  comment,
  canEdit,
  onEdit,
  onDelete,
}: {
  comment: IssueComment;
  canEdit: boolean;
  onEdit: (comment: IssueComment, body: string) => Promise<void>;
  onDelete: (comment: IssueComment) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(comment.body);
  const [confirming, setConfirming] = useState(false);
  return (
    <motion.li variants={listItem} className="group">
      <p className="flex items-center justify-between gap-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
        <Person name={comment.author} />
        <span className="flex shrink-0 items-center gap-1">
          {canEdit && !editing && (
            <>
              <button onClick={() => setEditing(true)} className="rounded p-0.5 opacity-0 transition-opacity hover:bg-[var(--color-surface-2)] focus:opacity-100 group-hover:opacity-100" aria-label={t("عدّل التعليق")}>
                <PencilIcon className="h-3 w-3" />
              </button>
              {confirming ? (
                <button onClick={() => void onDelete(comment)} className="rounded px-1 text-[11px]" style={{ color: "var(--color-danger)" }} onMouseLeave={() => setConfirming(false)}>
                  {t("احذف؟")}
                </button>
              ) : (
                <button onClick={() => setConfirming(true)} className="rounded p-0.5 opacity-0 transition-opacity hover:bg-[var(--color-surface-2)] focus:opacity-100 group-hover:opacity-100" aria-label={t("احذف التعليق")}>
                  <TrashIcon className="h-3 w-3" />
                </button>
              )}
            </>
          )}
          {comment.created_at && <span>{timeAgo(comment.created_at)}</span>}
        </span>
      </p>
      {editing ? (
        <div className="mt-1 flex flex-col gap-1.5">
          <AutoTextarea className="input min-h-20 text-sm" dir="auto" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex gap-1.5">
            <Button className="px-2.5 py-1 text-xs" onClick={async () => { await onEdit(comment, body); setEditing(false); }} disabled={!body.trim()}>
              {t("احفظ")}
            </Button>
            <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => { setBody(comment.body); setEditing(false); }}>
              {t("إلغاء")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1 text-sm">
          <Markdown text={comment.body} />
        </div>
      )}
    </motion.li>
  );
}
