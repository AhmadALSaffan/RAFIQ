/**
 * The tasks themselves: a card for each one that's still going — with what it's doing, and
 * its question to answer right there — and a line for each one that's over.
 */

import { memo, useEffect, useRef, useState } from "react";
import { cancelTask, resolvePermission, subscribeTask } from "../../lib/api";
import { folderName } from "../../lib/folders";
import { tasksCell } from "../../lib/lists";
import { permissionLabelOf, type PermissionAnswer } from "../../lib/permissions";
import { clockTime, timeAgo } from "../../lib/time";
import { notify, notifyFailed } from "../../lib/toast";
import type { LlmModel, TaskDetail, TaskEvent, TaskSummary } from "../../lib/types";
import { useElementMenu } from "../../components/ContextMenu";
import { ChatIcon, CheckCircleIcon, ClockIcon, ListIcon, PaperclipIcon, RefreshIcon, StopIcon, TrashIcon, XCircleIcon } from "../../components/Icons";
import { AskBody } from "../../components/steps";
import { doing } from "../chat/WorkStatus";
import { finishedSteps } from "./pieces";
import { t } from "../../i18n";

/** What a row can do; the same object for the whole list. */
export interface RowActs {
  open: (id: string) => void;
  rerun: (task: TaskSummary) => void;
  remove: (id: string) => void;
}

type Ask = Extract<TaskEvent, { type: "permission_request" }>;

export const isLive = (task: TaskSummary) => task.status === "running" || task.status === "pending" || task.status === "queued" || task.status === "planned" || task.needs_approval;

function useTaskMenu(task: TaskSummary, acts: RowActs) {
  const menu = useElementMenu();
  return menu(() => [
    { id: "open", label: t("افتح المهمة"), onSelect: () => acts.open(task.id) },
    { id: "rerun", label: t("شغّلها من جديد"), onSelect: () => acts.rerun(task) },
    { id: "copy", label: t("انسخ العنوان"), onSelect: () => void navigator.clipboard.writeText(task.title) },
    { id: "delete", label: t("احذف المهمة"), onSelect: () => acts.remove(task.id), danger: true },
  ]);
}

/** The task's own steps as they come, while it runs. */
function useSteps(id: string, on: boolean): TaskDetail | null {
  const [live, setLive] = useState<TaskDetail | null>(null);
  useEffect(() => {
    if (on) return subscribeTask(id, setLive);
    setLive(null);
  }, [id, on]);
  return live;
}

function nowDoing(events: TaskEvent[]): string {
  const last = events[events.length - 1];
  return last?.type === "tool_call" ? doing(last.call.tool, last.call.args) : t("رفيق عم يفكّر…");
}

export const LiveTask = memo(function LiveTask({ task, index, model, focused, watch, acts }: { task: TaskSummary; index: number; model?: LlmModel; focused: boolean; /** Follow its steps (a socket each, so not for a long line of them). */ watch: boolean; acts: RowActs }) {
  const onMenu = useTaskMenu(task, acts);
  const going = task.status === "running" || task.status === "pending" || task.needs_approval;
  const live = useSteps(task.id, watch && going);
  const [answered, setAnswered] = useState<string | null>(null);
  const [always, setAlways] = useState(false);
  const [stopping, setStopping] = useState(false);
  const ask = live?.events.find((e): e is Ask => e.type === "permission_request" && e.resolution === "pending");
  const planned = task.status === "planned";
  const waiting = Boolean(ask) || planned || task.needs_approval;

  // It ended: the list hears of it now, not at its next turn.
  const over = live !== null && live.status !== "running" && live.status !== "pending" && live.status !== task.status;
  useEffect(() => {
    if (over) void tasksCell.refresh({ anew: true }).catch(() => undefined);
  }, [over]);

  function answer(what: PermissionAnswer) {
    if (!ask || answered === ask.id) return;
    setAnswered(ask.id);
    resolvePermission(task.id, ask.id, what)
      .then(() => {
        if (what === "always") notify({ type: "success", title: t("«{0}» صارت بدون سؤال", { 0: permissionLabelOf(ask.call.tool) }), description: t("فيك ترجّعها من الإعدادات ← السماحيات") });
        void tasksCell.refresh({ anew: true }).catch(() => undefined);
      })
      .catch((e) => {
        setAnswered(null);
        notifyFailed(t("ما وصل جوابك لرفيق، جرّب كمان مرة"), e);
      });
  }

  async function stop() {
    setStopping(true);
    try {
      await cancelTask(task.id);
      await tasksCell.refresh({ anew: true });
    } catch (e) {
      notifyFailed(t("ما قدرت أوقّفها"), e);
    } finally {
      setStopping(false);
    }
  }

  const steps = live ? finishedSteps(live.events) : 0;
  const line = planned
    ? t("كتب خطة وناطر موافقتك")
    : task.status === "queued"
      ? t("بالدور")
      : [ask ? "" : live ? nowDoing(live.events) : t("عم تشتغل"), steps > 0 && t("{0} خطوة", { 0: steps }), timeAgo(task.created_at)].filter(Boolean).join(" · ");
  return (
    <li className="live-task" data-ask={waiting} data-focused={focused} data-task-row={index} style={{ ["--i" as string]: Math.min(index, 8) }} onContextMenu={onMenu}>
      <div className="flex items-center gap-3">
        <span className="live-dot" data-going={going && !waiting} aria-hidden />
        <button type="button" className="live-open" onClick={() => acts.open(task.id)}>
          <span className="block truncate font-semibold" dir="auto">
            {task.title}
          </span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--color-ink-muted)" }} title={model?.name}>
            {line}
          </span>
        </button>
        {planned && (
          <button type="button" className="tap tap-text tap-go" onClick={() => acts.open(task.id)}>
            <ListIcon className="h-4 w-4" />
            {t("شوف الخطة")}
          </button>
        )}
        {!planned && (
          <button type="button" className="tap" disabled={stopping} onClick={() => void stop()} aria-label={`${t("وقّفها")}: ${task.title}`} title={t("وقّفها")}>
            <StopIcon className="h-[17px] w-[17px]" />
          </button>
        )}
      </div>
      {ask && (
        <div className="mt-3 border-t pt-3" style={{ borderColor: "var(--color-border)" }} role="group" aria-label={task.title}>
          <AskBody key={ask.id} call={ask.call} folder={task.working_dir} busy={answered === ask.id} always={always} onAlways={setAlways} onAnswer={answer} />
        </div>
      )}
      {going && !waiting && (
        <span className="live-line" aria-hidden>
          <span className="loop-sweep" />
        </span>
      )}
    </li>
  );
});

export const DoneTask = memo(function DoneTask({ task, index, model, focused, acts }: { task: TaskSummary; index: number; model?: LlmModel; focused: boolean; acts: RowActs }) {
  const onMenu = useTaskMenu(task, acts);
  const [sure, setSure] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const ok = task.status === "completed";
  const files = task.attachments?.length ?? 0;
  return (
    <li className="line" data-focused={focused} data-task-row={index} onContextMenu={onMenu} onMouseLeave={() => setSure(false)}>
      <button type="button" className="line-open" onClick={() => acts.open(task.id)}>
        {ok ? <CheckCircleIcon style={{ color: "var(--color-success)" }} /> : <XCircleIcon style={{ color: task.status === "failed" ? "var(--color-danger)" : "var(--color-ink-muted)" }} />}
        <span className="min-w-0 truncate" dir="auto">
          {task.title}
        </span>
        <span className="line-more">
          {task.status === "cancelled" && <span>{t("وقفت")}</span>}
          {task.status === "failed" && <span style={{ color: "var(--color-danger)" }}>{t("ما زبطت")}</span>}
          <span className="truncate">{model?.name ?? ""}</span>
          {/* A folder made for the task alone says nothing its title doesn't. */}
          {task.working_dir && !task.working_dir.endsWith(`-${task.id.slice(0, 6)}`) && (
            <span className="line-folder truncate" title={task.working_dir} dir="auto">
              {folderName(task.working_dir)}
            </span>
          )}
          {task.origin?.chat_id && (
            <span title={t("من المحادثة")}>
              <ChatIcon />
            </span>
          )}
          {task.origin?.schedule_id && (
            <span title={t("مهمة مجدولة")}>
              <ClockIcon />
            </span>
          )}
          {files > 0 && (
            <span className="num flex items-center gap-1" title={t("مرفقات")}>
              <PaperclipIcon />
              {files}
            </span>
          )}
        </span>
      </button>
      <span className="line-when num">{clockTime(task.updated_at)}</span>
      <span className="line-acts" data-sure={sure}>
        <button type="button" className="tap tap-m" onClick={() => acts.rerun(task)} aria-label={`${t("شغّلها من جديد")}: ${task.title}`} title={t("شغّلها من جديد")}>
          <RefreshIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={`tap tap-m ${sure ? "tap-text tap-no" : ""}`}
          onClick={() => {
            if (sure) return acts.remove(task.id);
            setSure(true);
            clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setSure(false), 4000);
          }}
          aria-label={sure ? t("تأكيد الحذف") : `${t("حذف المهمة")}: ${task.title}`}
          title={sure ? t("اضغط مرة ثانية للحذف") : t("حذف")}
        >
          <TrashIcon className="h-4 w-4" />
          {sure && t("حذف؟")}
        </button>
      </span>
    </li>
  );
});
