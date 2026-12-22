/**
 * One task, start to finish: the request, every step the agent took, and full control
 * over it — stop it, run it again, open its folder, or delete it.
 *
 * Live updates arrive over the task WebSocket, so the page reads as it happens; when the
 * run lands while the user is watching, the completion sweep plays once.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { approveTaskPlan, cancelTask, createTask, deleteTask, getTask, rejectTaskPlan, resolvePermission, resumeTask, subscribeTask } from "../../lib/api";
import type { TaskDetail, TaskEvent, ToolCall } from "../../lib/types";
import { same, useCell } from "../../lib/cached";
import { modelsCell, tasksCell } from "../../lib/lists";
import { folderName, revealPath } from "../../lib/folders";
import { easeOutExpo } from "../../lib/motion";
import { clockTime } from "../../lib/time";
import { StatusPill } from "../../components/StatusPill";
import { BrandMark } from "../../components/BrandMark";
import { CompletionSweep } from "../../components/Feedback";
import { SureButton } from "../../components/SureButton";
import { usePageMenu } from "../../components/ContextMenu";
import {
  AlertIcon,
  ChatIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  ListIcon,
  FolderIcon,
  RefreshIcon,
  SpinnerIcon,
  StopIcon,
} from "../../components/Icons";
import { DrawnCheck, LoadFailed } from "../../components/ui";
import { Markdown } from "../../components/Markdown";
import { PermissionCard, ToolCard } from "../../components/steps";
import { WorkStatus } from "../chat/WorkStatus";
import { AttachmentGallery } from "../../components/Attachments";
import { canResume, finishedSteps, formatDuration } from "./pieces";
import { fieldDir } from "../../lib/bidi";
import { ChangesPanel } from "./ChangesPanel";

import { t } from "../../i18n";
import { isGuideKind, showGuide } from "../../lib/guides";
import { permissionLabelOf, type PermissionAnswer } from "../../lib/permissions";
import { notify, notifyFailed } from "../../lib/toast";
import { openExternal } from "../../lib/links";
import { GitIcon as BranchIcon, PullRequestIcon } from "../../components/Icons";
import { Skeleton } from "../../components/easy/skeleton";
import { AutoTextarea } from "../../components/AutoTextarea";

/** The task, or why it can't be shown (gone, or the agent didn't answer). */
async function loadTask(id: string): Promise<TaskDetail> {
  const found = await getTask(id);
  if (!found) throw new Error(t("المهمة مش موجودة، يمكن انحذفت."));
  return found;
}

type Block =
  | { kind: "message"; key: string; text: string }
  | { kind: "tool"; key: string; call?: ToolCall; tool: string; result?: { ok: boolean; output: string } }
  | { kind: "permission"; key: string; event: Extract<TaskEvent, { type: "permission_request" }> }
  | { kind: "plan"; key: string; text: string }
  | { kind: "note"; key: string; text: string; ok?: boolean }
  | { kind: "error"; key: string; message: string; guide?: string | null; provider?: string | null };

/** Pairs each tool_call with the tool_result that follows it so they read as one step. */
function toBlocks(events: TaskEvent[]): Block[] {
  const blocks: Block[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "message") blocks.push({ kind: "message", key: e.id, text: e.text });
    else if (e.type === "tool_call") {
      const next = events[i + 1];
      if (next?.type === "tool_result" && next.tool === e.call.tool) {
        blocks.push({ kind: "tool", key: e.id, call: e.call, tool: e.call.tool, result: { ok: next.ok, output: next.output } });
        i++;
      } else {
        blocks.push({ kind: "tool", key: e.id, call: e.call, tool: e.call.tool });
      }
    } else if (e.type === "tool_result") {
      blocks.push({ kind: "tool", key: e.id, tool: e.tool, result: { ok: e.ok, output: e.output } });
    } else if (e.type === "permission_request") blocks.push({ kind: "permission", key: e.id, event: e });
    else if (e.type === "plan") blocks.push({ kind: "plan", key: e.id, text: e.text });
    else if (e.type === "plan_approved") blocks.push({ kind: "note", key: e.id, text: t("وافقت على الخطة — بلّش التنفيذ.") });
    else if (e.type === "resumed") blocks.push({ kind: "note", key: e.id, text: t("كمّلت المهمة من وين وقفت.") });
    else if (e.type === "error") blocks.push({ kind: "error", key: e.id, message: e.message, guide: e.kind, provider: e.provider });
    else if (e.type === "issue_update") blocks.push({ kind: "note", key: e.id, text: e.text, ok: e.ok });
    else if (e.type === "tools_trimmed") blocks.push({ kind: "note", key: e.id, text: e.text, ok: false });
  }
  return blocks;
}

export function TaskDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [task, setTask] = useState<TaskDetail | null>(null);
  const { data: models = [] } = useCell(modelsCell);
  const [missing, setMissing] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sweep, setSweep] = useState<"success" | "danger" | null>(null);
  const [copied, setCopied] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const bottomRef = useRef<HTMLDivElement>(null);
  const resolveRef = useRef<(eventId: string, answer: PermissionAnswer, tool?: string) => void>(() => undefined);
  const onResolve = useCallback((eventId: string, answer: PermissionAnswer, tool?: string) => resolveRef.current(eventId, answer, tool), []);
  const lastStatus = useRef<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    lastStatus.current = null;
    setMissing(null);
    // Another task's page: its steps don't stay on screen while this one loads.
    setTask((prev) => (prev?.id === id ? prev : null));
    loadTask(id)
      .then((found) => !cancelled && setTask(found))
      .catch((e: Error) => !cancelled && setMissing(e));
    // The WS snapshot only carries status+events, so it is merged onto the fetched task
    // rather than replacing it — and dropped entirely if it beats the fetch, because a
    // half-populated task (no prompt, no timestamps) would render as a broken page.
    const unsubscribe = subscribeTask(id, (t) => setTask((prev) => (prev ? { ...prev, ...t } : prev)));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [id, attempt]);

  const status = task?.status ?? null;

  // Play the sweep only on a real transition seen on this screen — never on first paint.
  useEffect(() => {
    if (!status) return;
    const previous = lastStatus.current;
    lastStatus.current = status;
    if (!previous || previous === status) return;
    if (status === "completed") setSweep("success");
    else if (status === "failed" || status === "cancelled") setSweep("danger");
    // The socket only sends status+events, so fields like updated_at go stale the moment
    // the run ends — fetch once more so the finished time (and the duration) are real.
    if (id && status !== "running" && status !== "pending" && status !== "queued") {
      getTask(id)
        .then((fresh) => fresh && setTask((prev) => (prev?.id === fresh.id ? { ...prev, ...fresh } : prev)))
        .catch(() => undefined); // what the socket brought is already on screen
    }
  }, [status, id]);

  useEffect(() => {
    if (status !== "running" && status !== "pending") return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [status]);

  const events = task?.events;
  // A block keeps its object while its events do, so only the step that moved is drawn again.
  const kept = useRef<Block[]>([]);
  const blocks = useMemo(() => {
    const before = new Map(kept.current.map((b) => [b.key, b]));
    kept.current = toBlocks(events ?? []).map((b) => {
      const old = before.get(b.key);
      return old && same(old, b) ? old : b;
    });
    return kept.current;
  }, [events]);
  const running = status === "running" || status === "pending";
  const isActive = running || status === "queued";
  const waitingOnUser = blocks.some((b) => b.kind === "permission" && b.event.resolution === "pending");
  const lastBlock = blocks[blocks.length - 1];
  const toolInFlight = lastBlock?.kind === "tool" && !lastBlock.result;

  useEffect(() => {
    // Follow new steps only while the reader is already at the end — scrolling up to read an
    // earlier step must not be yanked back down (nor fought by a smooth scroll) on every event.
    const end = bottomRef.current;
    if (isActive && end && end.getBoundingClientRect().top - window.innerHeight < 240) {
      end.scrollIntoView({ block: "end" });
    }
  }, [blocks.length, isActive]);

  const copyPrompt = useCallback(() => {
    if (!task) return;
    void navigator.clipboard.writeText(task.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }, [task]);

  const rerun = useCallback(async () => {
    if (!task || rerunning) return;
    setRerunning(true);
    try {
      const fresh = await createTask({
        title: task.title,
        prompt: task.prompt,
        modelId: task.model_id,
        workingDir: task.working_dir ?? undefined,
        attachmentIds: (task.attachments ?? []).map((a) => a.id),
        mode: task.mode ?? "auto",
        workspaceId: task.workspace_id ?? null,
      });
      navigate(`/tasks/${fresh.id}`);
    } catch (e) {
      notifyFailed(t("ما قدرت أشغّلها من جديد"), e);
    } finally {
      setRerunning(false);
    }
  }, [task, rerunning, navigate]);

  const resume = useCallback(async () => {
    if (!task || resuming) return;
    setResuming(true);
    setResumeError(null);
    try {
      const updated = await resumeTask(task.id);
      // The socket brings the marker event and the new status; this just makes it instant.
      setTask((prev) => (prev ? { ...prev, ...updated, events: prev.events } : prev));
    } catch (error) {
      setResumeError(error instanceof Error && error.message ? error.message : t("ما قدرت أكمّل المهمة."));
    } finally {
      setResuming(false);
    }
  }, [task, resuming]);

  usePageMenu(() => [
    { id: "back", label: t("رجوع للمهام"), onSelect: () => navigate("/tasks") },
    { id: "copy-prompt", label: t("انسخ الطلب"), onSelect: copyPrompt, disabled: !task },
    { id: "resume", label: t("كمّل من وين وقفت"), onSelect: () => void resume(), disabled: !task || !canResume(task.status) || resuming },
    { id: "rerun", label: t("شغّلها من جديد"), onSelect: () => void rerun(), disabled: !task },
    {
      id: "folder",
      label: t("افتح المجلد"),
      onSelect: () => task?.working_dir && void revealPath(task.working_dir),
      disabled: !task?.working_dir,
    },
  ]);

  if (!task) {
    return (
      <div className="home home-slim">
        <BackLink onClick={() => navigate("/tasks")} />
        {missing ? (
          <LoadFailed className="mt-6" text={t("ما قدرت أفتح المهمة.")} error={missing} onRetry={() => setAttempt((n) => n + 1)} />
        ) : (
          <div className="mt-6 flex flex-col gap-3">
            <Skeleton className="h-7 w-2/3 rounded-md" />
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-24 rounded-lg" />
          </div>
        )}
      </div>
    );
  }

  const model = models.find((m) => m.id === task.model_id);
  // While it runs the row's updated_at stands still, so count against the ticking clock.
  const duration = running
    ? formatDuration(task.created_at, new Date(now).toISOString())
    : formatDuration(task.created_at, task.updated_at);

  function handleResolve(eventId: string, answer: PermissionAnswer, tool?: string) {
    if (!id) return;
    const resolution = answer === "denied" ? "denied" : "approved";
    // Optimistic: the banner settles immediately; the WS event_updated confirms it.
    setTask((prev) =>
      prev
        ? {
            ...prev,
            events: prev.events.map((e) => (e.id === eventId && e.type === "permission_request" ? { ...e, resolution } : e)),
          }
        : prev,
    );
    resolvePermission(id, eventId, answer)
      .then(() => {
        if (answer === "always" && tool) notify({ type: "success", title: t("«{0}» صارت بدون سؤال", { 0: permissionLabelOf(tool) }), description: t("فيك ترجّعها من الإعدادات ← السماحيات") });
      })
      .catch((e) => {
        // The question goes back up: the task is still waiting for it.
        setTask((prev) =>
          prev ? { ...prev, events: prev.events.map((x) => (x.id === eventId && x.type === "permission_request" ? { ...x, resolution: "pending" } : x)) } : prev,
        );
        notifyFailed(t("ما وصل جوابك لرفيق، جرّب كمان مرة"), e);
      });
  }
  resolveRef.current = handleResolve;

  return (
    <div className="home home-slim relative">
      <CompletionSweep show={sweep !== null} tone={sweep ?? "success"} onDone={() => setSweep(null)} />

      <header className="pb-5">
        <div className="flex items-center gap-1.5">
          <BackLink onClick={() => navigate("/tasks")} />
          <span className="flex-1" />
          {isActive && (
            <button
              type="button"
              className="tap tap-text tap-no"
              onClick={() => {
                if (id) cancelTask(id).catch((e) => notifyFailed(t("ما قدرت أوقف المهمة"), e));
              }}
            >
              <StopIcon className="h-3.5 w-3.5" />
              {t("إيقاف")}
            </button>
          )}
          <button type="button" className="tap tap-text on-bg" onClick={() => void rerun()} disabled={rerunning}>
            {rerunning ? <SpinnerIcon className="h-3.5 w-3.5" /> : <RefreshIcon className="h-4 w-4" />}
            {t("شغّلها من جديد")}
          </button>
          <SureButton
            className="tap on-bg"
            label={t("حذف المهمة")}
            ask={isActive ? t("أوقف واحذف") : t("احذف")}
            onSure={() => {
              if (!id) return;
              deleteTask(id)
                .then(() => {
                  tasksCell.set((list) => (list ?? []).filter((x) => x.id !== id));
                  navigate("/tasks", { replace: true });
                })
                .catch((e) => notifyFailed(t("ما قدرت أحذف"), e));
            }}
          />
        </div>
        <h1 className="mt-3 text-[30px] font-extrabold leading-tight" style={{ textWrap: "balance" }} dir="auto">
          {task.title}
        </h1>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13.5px]" style={{ color: "var(--color-ink-muted)" }}>
          <StatusPill status={task.status} />
          <span className="num" title={t("بلّشت {0}", { 0: clockTime(task.created_at) })}>
            {duration ?? "—"}
          </span>
          <span className="num">{blocks.length === 1 ? t("خطوة وحدة") : t("{0} خطوة", { 0: blocks.length })}</span>
          <span className="num" title={t("{0} توكن", { 0: (task.tokens ?? 0).toLocaleString("en") })}>
            <bdi dir="ltr">${(task.cost_usd ?? 0).toFixed((task.cost_usd ?? 0) < 0.1 ? 3 : 2)}</bdi>
          </span>
          <span className="flex items-center gap-1.5">
            {model && <BrandMark provider={model.provider} className="h-3.5 w-3.5" />}
            <bdi>{model?.name ?? task.model_id}</bdi>
          </span>
          {task.origin?.chat_id && (
            <button type="button" onClick={() => navigate(`/chat/${task.origin!.chat_id}`)} className="flex items-center gap-1.5 hover:text-[var(--color-ink)]">
              <ChatIcon className="h-4 w-4" />
              {t("انعملت من محادثة")}
            </button>
          )}
          {task.issue && (
            <button type="button" onClick={() => navigate(`/work?open=${encodeURIComponent(`${task.issue!.integration_id}::${task.issue!.key}`)}`)} className="flex items-center gap-1.5 hover:text-[var(--color-ink)]" title={task.issue.title}>
              <BrandMark provider={task.issue.provider} className="h-3.5 w-3.5" />
              <span className="font-mono text-xs" dir="ltr">
                {task.issue.key}
              </span>
            </button>
          )}
          {task.issue?.branch && (
            <span className="flex items-center gap-1 font-mono text-xs" dir="ltr" title={t("الفرع")}>
              <BranchIcon className="h-3.5 w-3.5" />
              {task.issue.branch}
            </span>
          )}
          {task.issue?.pr_url && (
            <button type="button" onClick={() => void openExternal(task.issue!.pr_url!)} className="flex items-center gap-1.5 hover:text-[var(--color-ink)]">
              <PullRequestIcon className="h-4 w-4" />
              {t("طلب الدمج")}
            </button>
          )}
        </div>
      </header>

      <div className="page-panel mb-4 p-5">
        <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
          {task.prompt}
        </p>
        {task.attachments && task.attachments.length > 0 && (
          <div className="mt-3">
            <AttachmentGallery attachments={task.attachments} />
          </div>
        )}
        <div className="-mb-2 -ms-2 mt-2 flex flex-wrap items-center gap-1">
          <button type="button" className="tap tap-m tap-text" onClick={copyPrompt}>
            {copied ? <DrawnCheck className="h-3.5 w-3.5" /> : <CopyIcon className="h-3.5 w-3.5" />}
            {copied ? t("انتسخ") : t("انسخ الطلب")}
          </button>
          {task.working_dir && (
            <button type="button" className="tap tap-m tap-text" onClick={() => void revealPath(task.working_dir!)} title={t("افتح {0}", { 0: task.working_dir })}>
              <FolderIcon className="h-3.5 w-3.5" />
              <bdi>{folderName(task.working_dir)}</bdi>
            </button>
          )}
        </div>
      </div>

      <AnimatePresence>
        {canResume(task.status) && (
          <ResumeBanner
            key="resume"
            done={finishedSteps(task.events)}
            busy={resuming}
            error={resumeError}
            onResume={() => void resume()}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {task.status === "queued" && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.2 } }}
            transition={{ duration: 0.35, ease: easeOutExpo }}
            className="page-panel mb-4 flex items-center gap-3 px-5 py-3.5 text-sm"
            style={{ color: "var(--color-ink-muted)" }}
          >
            <span className="loop-spin inline-flex" style={{ animationDuration: "2.4s", animationTimingFunction: "ease-in-out" }}>
              <ClockIcon className="h-5 w-5" />
            </span>
            {t("بالانتظار — رح تبلّش لحالها أول ما تخلص المهام اللي بتعدّل نفس الملفات أو اللي لازم تخلص قبلها.")}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {task.status === "planned" && (
          <PlanApproval
            key="plan"
            plan={task.plan ?? ""}
            onApprove={async (plan) => {
              const updated = await approveTaskPlan(task.id, plan);
              setTask((prev) => (prev ? { ...prev, ...updated, events: prev.events } : prev));
            }}
            onReject={async () => {
              const updated = await rejectTaskPlan(task.id);
              setTask((prev) => (prev ? { ...prev, ...updated, events: prev.events } : prev));
            }}
          />
        )}
      </AnimatePresence>

      <ChangesPanel key={task.id} taskId={task.id} status={task.status} />

      {blocks.length > 0 && (
      <ol className="page-panel flex flex-col gap-3 p-5">
        <AnimatePresence initial={false}>
          {blocks.map((block, i) => (
            <motion.li
              key={block.key}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.36, ease: easeOutExpo }}
              className="flex gap-3"
            >
              <span className="num w-6 shrink-0 pt-1.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }} aria-hidden>
                {String(i + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0 flex-1">
                <BlockView block={block} onResolve={onResolve} />
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      )}

      <AnimatePresence>
        {running && !waitingOnUser && !toolInFlight && (
          <motion.div
            key="thinking"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.28, ease: easeOutExpo }}
            className="mt-4"
          >
            <WorkStatus />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {task.status === "completed" && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: easeOutExpo }}
            className="page-panel mt-6 flex flex-wrap items-center gap-3 px-5 py-3 text-[15px] font-semibold"
            style={{ color: "var(--color-success)" }}
          >
            <DrawnCheck className="h-5 w-5" />
            {t("خلصت المهمة")}{duration ? t(" بـ{0}", { 0: duration }) : ""}
            {task.working_dir && (
              <button type="button" className="tap tap-text tap-field ms-auto" onClick={() => void revealPath(task.working_dir!)}>
                <FolderIcon className="h-4 w-4" />
                {t("شوف الملفات")}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <div ref={bottomRef} />
    </div>
  );
}

/** A task that stopped midway: continue from the failure point, or start over from the top. */
function ResumeBanner({ done, busy, error, onResume }: { done: number; busy: boolean; error: string | null; onResume: () => void }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.2 } }}
      transition={{ duration: 0.35, ease: easeOutExpo }}
      className="page-panel mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium" dir="auto">
          {done > 0 ? t("خلّصت {0} خطوة قبل ما توقف — كمّلها من وين وقفت من غير ما تعيد اللي انعمل.", { 0: done }) : t("وقفت المهمة قبل ما تخلّص أي خطوة.")}
        </p>
        <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>
          {t("«شغّلها من جديد» بتبلّش مهمة جديدة من الأول.")}
        </p>
        {error && (
          <p className="mt-1 text-xs" style={{ color: "var(--color-danger)" }} role="alert">
            {error}
          </p>
        )}
      </div>
      <button type="button" className="tap tap-text tap-go" onClick={onResume} disabled={busy}>
        {busy && <SpinnerIcon className="h-4 w-4" />}
        {t("كمّل من وين وقفت")}
      </button>
    </motion.section>
  );
}

/** Plan mode: the model's plan, editable, waiting for a yes before anything runs. */
function PlanApproval({ plan, onApprove, onReject }: { plan: string; onApprove: (plan: string) => Promise<void>; onReject: () => Promise<void> }) {
  const [text, setText] = useState(plan);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  async function run(kind: "approve" | "reject") {
    setBusy(kind);
    try {
      if (kind === "approve") await onApprove(text.trim() || plan);
      else await onReject();
    } catch (e) {
      notifyFailed(t("ما وصل جوابك لرفيق، جرّب كمان مرة"), e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.2 } }}
      transition={{ duration: 0.35, ease: easeOutExpo }}
      className="page-panel mb-4 p-5"
    >
      <div className="mb-3 flex items-center gap-2 text-sm font-medium">
        <ListIcon className="h-4 w-4" style={{ color: "var(--color-pending)" }} />
        {t("الخطة جاهزة — راجعها قبل ما ينفّذ")}
        <button type="button" onClick={() => setEditing((v) => !v)} className="tap tap-m tap-text ms-auto">
          {editing ? t("عرض") : t("عدّل الخطة")}
        </button>
      </div>
      {editing ? (
        <AutoTextarea value={text} onChange={(e) => setText(e.target.value)} rows={12} className="input resize-y font-mono text-xs leading-5" dir={fieldDir(text)} />
      ) : (
        <div className="rounded-[10px] px-4 py-3" style={{ background: "var(--color-surface-2)" }}>
          <Markdown text={text} />
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" className="tap tap-text tap-go" onClick={() => void run("approve")} disabled={busy !== null}>
          {busy === "approve" && <SpinnerIcon className="h-4 w-4" />}
          {t("وافق ونفّذ")}
        </button>
        <button type="button" className="tap tap-text" onClick={() => void run("reject")} disabled={busy !== null}>
          {t("ارفض")}
        </button>
        <p className="ms-auto self-center text-xs" style={{ color: "var(--color-ink-muted)" }}>
          {t("لسا ما تغيّر شي بمجلدك.")}
        </p>
      </div>
    </motion.section>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="tap tap-text on-bg -ms-2">
      <ChevronDownIcon className="h-4 w-4 rotate-90 rtl:-rotate-90" />
      {t("المهام")}
    </button>
  );
}

const BlockView = memo(function BlockView({
  block,
  onResolve,
}: {
  block: Block;
  onResolve: (eventId: string, resolution: PermissionAnswer, tool?: string) => void;
}) {
  if (block.kind === "message") return <Markdown text={block.text} />;
  if (block.kind === "plan") {
    return (
      <div className="page-panel px-5 py-4">
        <p className="mb-2 text-[13px] font-semibold" style={{ color: "var(--color-ink-muted)" }}>
          {t("الخطة")}
        </p>
        <Markdown text={block.text} />
      </div>
    );
  }
  if (block.kind === "note") {
    return (
      <p className="flex items-center gap-1.5 text-xs font-medium" style={{ color: block.ok === false ? "var(--color-warning, var(--color-danger))" : "var(--color-success)" }}>
        {block.ok === false ? <AlertIcon className="h-3.5 w-3.5" /> : <DrawnCheck className="h-3.5 w-3.5" />}
        {block.text}
      </p>
    );
  }
  if (block.kind === "tool") return <ToolCard tool={block.tool} args={block.call?.args} result={block.result} />;
  if (block.kind === "permission") {
    return (
      <PermissionCard
        call={block.event.call}
        resolution={block.event.resolution}
        onResolve={(resolution) => onResolve(block.event.id, resolution, block.event.call.tool)}
      />
    );
  }
  return (
    <div
      className="flex items-start gap-2 rounded-[14px] border px-4 py-3 text-sm"
      style={{ borderColor: "var(--color-danger)", color: "var(--color-danger)" }}
    >
      <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{block.message}</span>
      {isGuideKind(block.guide) && (
        <button
          type="button"
          onClick={() => showGuide({ kind: block.guide, provider: block.provider })}
          className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium underline underline-offset-4"
          style={{ color: "var(--color-ink)" }}
        >
          {t("شو أعمل؟")}
        </button>
      )}
    </div>
  );
});
