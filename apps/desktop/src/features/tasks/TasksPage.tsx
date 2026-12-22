/**
 * The tasks: one box that starts them (now, at an hour, or when something happens), and under
 * it what's waiting for you, what's running, and a line for each one that's over.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createTask, deleteTask, getTask } from "../../lib/api";
import { useBatches } from "../../lib/batches";
import { fieldDir } from "../../lib/bidi";
import { useCell } from "../../lib/cached";
import { inWorkspace, modelsCell, tasksCell } from "../../lib/lists";
import { dayLabel, parseUtc } from "../../lib/time";
import { notifyFailed } from "../../lib/toast";
import type { LlmModel, TaskSummary } from "../../lib/types";
import { useCurrentWorkspaceId } from "../../lib/workspace";
import { BoxTabs } from "../../components/BoxTabs";
import { usePageMenu } from "../../components/ContextMenu";
import { BoltIcon, ClockIcon, EyeIcon, SearchIcon, TasksIcon, XIcon } from "../../components/Icons";
import { Ideas } from "../../components/Ideas";
import { PageDialog } from "../../components/PageDialog";
import { PageScene } from "../../components/PageScene";
import { Segments } from "../../components/Segments";
import { Skeleton } from "../../components/easy/skeleton";
import { Button, LoadFailed } from "../../components/ui";
import { blankDraft, type TaskDraft, type When } from "./draft";
import { DoneTask, isLive, LiveTask, type RowActs } from "./rows";
import { ScheduleTiles } from "./ScheduleTiles";
import { TaskBox } from "./TaskBox";
import { BUILTIN_TEMPLATES, TemplatesPanel } from "./TemplatesPanel";
import { t } from "../../i18n";

const NO_TASKS: TaskSummary[] = [];
const NO_MODELS: LlmModel[] = [];
/** How many running tasks have their steps followed at once. */
const WATCHED = 5;

type Ended = "all" | "ok" | "bad";

// What's written stays while the app is open: leaving for a moment loses nothing.
let kept: TaskDraft = blankDraft();

/** Waiting for the user, then running, then in line. */
const turn = (x: TaskSummary) => (x.needs_approval || x.status === "planned" ? 0 : x.status === "queued" ? 2 : 1);

/** Where things stand, in a few words. */
function standing(live: TaskSummary[], any: boolean): string {
  const asks = live.filter((x) => x.needs_approval).length;
  if (asks) return asks === 1 ? t("في وحدة ناطرة إذنك") : t("{0} ناطرين إذنك", { 0: asks });
  if (live.some((x) => x.status === "planned")) return t("في خطة ناطرة موافقتك");
  if (live.length) return live.length === 1 ? t("في وحدة عم تشتغل") : t("{0} عم يشتغلوا", { 0: live.length });
  return any ? t("كل شي خالص") : t("شو بدك رفيق يعمل؟");
}

export function TasksPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const workspaceId = useCurrentWorkspaceId();
  // The shell asks for the tasks every few seconds (it says when one finishes); the page
  // reads the same list, so a status moves here at the same moment.
  const tasksList = useCell(tasksCell);
  const modelsList = useCell(modelsCell);
  const tasks = useMemo(() => inWorkspace(tasksList.data, workspaceId) ?? NO_TASKS, [tasksList.data, workspaceId]);
  const models = modelsList.data ?? NO_MODELS;
  const usable = useMemo(() => models.filter((m) => m.verify_ok !== false), [models]);
  const modelOf = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);

  const [draft, setDraft] = useState(kept);
  const patch = useCallback((change: Partial<TaskDraft>) => setDraft((d) => ({ ...d, ...change })), []);
  useEffect(() => {
    kept = draft;
  }, [draft]);
  const [cheer, setCheer] = useState(0);
  const [templates, setTemplates] = useState(false);
  const [ended, setEnded] = useState<Ended>("all");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState(-1);
  const box = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  /** Something ready for the box: it's put in, and the words are at hand. */
  const fill = useCallback((change: Partial<TaskDraft>) => {
    setDraft((d) => ({ ...d, ...change }));
    requestAnimationFrame(() => {
      const el = box.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
      el?.closest(".home")?.scrollIntoView({ block: "start" });
    });
  }, []);

  // Links from elsewhere: ?new=1 (Ctrl+K), ?view=schedules and ?view=templates.
  const [asked, view] = [params.get("new") === "1", params.get("view")];
  useEffect(() => {
    if (!asked && !view) return;
    if (asked) fill({ when: "now", editing: null });
    if (view === "schedules") setDraft((d) => (d.when === "now" ? { ...d, when: "time" } : d));
    if (view === "templates") setTemplates(true);
    setParams(
      (p) => {
        p.delete("new");
        p.delete("view");
        return p;
      },
      { replace: true },
    );
  }, [asked, view, setParams, fill]);

  usePageMenu(() => [
    { id: "new-task", label: t("مهمة جديدة"), onSelect: () => fill({ when: "now", editing: null }), disabled: usable.length === 0 },
    { id: "refresh", label: t("حدّث القائمة"), onSelect: () => void Promise.all([tasksList.refresh(), modelsList.refresh()]) },
    { id: "search", label: t("دوّر بالمهام"), onSelect: () => searchRef.current?.focus() },
    { id: "chat", label: t("روح للمحادثات"), onSelect: () => navigate("/chat") },
  ]);

  // "5 minutes ago" keeps counting while the page is open.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const live = useMemo(() => tasks.filter(isLive).sort((a, b) => turn(a) - turn(b)), [tasks]);
  const over = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks
      .filter((x) => !isLive(x) && (ended === "all" || (x.status === "completed") === (ended === "ok")) && (!q || [x.title, x.working_dir, modelOf.get(x.model_id)?.name].some((v) => String(v ?? "").toLowerCase().includes(q))))
      .map((task) => ({ task, at: parseUtc(task.updated_at).getTime() }))
      .sort((a, b) => b.at - a.at)
      .map(({ task }) => task);
  }, [tasks, ended, search, modelOf]);
  const { limit, end, reach } = useBatches<HTMLDivElement>(over.length, { key: `${ended} ${search}` });
  const days = useMemo(() => {
    const groups: { day: string; from: number; tasks: TaskSummary[] }[] = [];
    over.slice(0, limit).forEach((task, i) => {
      const day = dayLabel(task.updated_at);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.tasks.push(task);
      else groups.push({ day, from: i, tasks: [task] });
    });
    return groups;
  }, [over, limit]);

  async function removeTask(id: string) {
    const without = (list: TaskSummary[] | undefined) => (list ?? []).filter((x) => x.id !== id);
    tasksCell.set(without);
    try {
      await deleteTask(id);
      tasksCell.set(without);
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void tasksList.refresh();
    }
  }

  /** Runs the same request again — the usual answer to a task that failed or drifted. */
  async function rerun(task: TaskSummary) {
    try {
      const full = await getTask(task.id);
      if (!full) throw new Error(t("المهمة مش موجودة، يمكن انحذفت."));
      const fresh = await createTask({
        title: full.title,
        prompt: full.prompt,
        modelId: full.model_id,
        workingDir: full.working_dir ?? undefined,
        attachmentIds: (full.attachments ?? []).map((a) => a.id),
        mode: full.mode ?? "auto",
        workspaceId: full.workspace_id ?? null,
      });
      tasksCell.set((list) => [fresh, ...(list ?? []).filter((x) => x.id !== fresh.id)]);
      box.current?.closest(".home")?.scrollIntoView({ block: "start", behavior: "smooth" });
    } catch (e) {
      notifyFailed(t("ما قدرت أشغّلها من جديد"), e);
    }
  }

  // One object for every row, so a row is drawn again only for its own changes.
  const latest = useRef({ removeTask, rerun, navigate });
  useLayoutEffect(() => {
    latest.current = { removeTask, rerun, navigate };
  });
  const acts = useMemo<RowActs>(
    () => ({
      open: (id) => void latest.current.navigate(`/tasks/${id}`),
      rerun: (task) => void latest.current.rerun(task),
      remove: (id) => void latest.current.removeTask(id),
    }),
    [],
  );

  // ↑/↓ walk the list and Enter opens — the list gets long after a few days of work. Bound to
  // the window so it works without clicking the page first; a box being typed in keeps its own
  // arrows, and Escape there hands the keys back to the list.
  const count = live.length + over.length;
  const keys = useRef({ cursor, live, over });
  useLayoutEffect(() => {
    keys.current = { cursor, live, over };
  });
  const listed = draft.when === "now" && !templates;
  useEffect(() => {
    if (!listed || !count) return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest("input, textarea, select, [contenteditable=true]"));
      if (event.defaultPrevented || (typing && event.key !== "Escape")) return;
      // A focused button or an open dialog keeps its own keys.
      if (target?.closest('[role="dialog"], [role="menu"], [role="tablist"], [role="radiogroup"]')) return;
      if (event.key === "Enter" && target?.closest("button, a")) return;
      const at = keys.current.cursor;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setCursor(Math.max(0, Math.min(count - 1, at < 0 ? (step > 0 ? 0 : count - 1) : at + step)));
      } else if (event.key === "Enter" && at >= 0) {
        event.preventDefault();
        const { live, over } = keys.current;
        const task = live[at] ?? over[at - live.length];
        if (task) acts.open(task.id);
      } else if (event.key === "Escape") {
        if (typing) target?.blur();
        setCursor(-1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listed, count, acts]);

  // Keep the keyboard cursor on screen as it walks past the fold (drawing that far first).
  if (cursor - live.length >= limit) reach(cursor - live.length);
  useEffect(() => {
    if (cursor >= 0) document.querySelector(`[data-task-row="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor, limit]);

  const noModel = Boolean(modelsList.data) && usable.length === 0;
  return (
    <div className="home home-slim">
      <div className="home-top">
        <PageScene person={draft.when === "now" ? "tasks" : "schedule"} writing={draft.text.trim().length > 0} cheer={cheer} />
        <h1 className="home-title">
          {t("المهام.")}
          <br />
          <span style={{ color: "var(--color-ink-muted)" }}>{standing(live, tasks.length > 0)}</span>
        </h1>
        <BoxTabs<When>
          tabs={[
            { id: "now", label: t("هلق"), Icon: BoltIcon },
            { id: "time", label: t("بموعد"), Icon: ClockIcon },
            { id: "event", label: t("لما يصير شي"), Icon: EyeIcon },
          ]}
          value={draft.when}
          onChange={(when) => patch({ when })}
          label={t("متى؟")}
          controls="tasks-list"
        />
      </div>

      <TaskBox
        ref={box}
        models={usable}
        draft={draft}
        patch={patch}
        onTemplates={() => setTemplates(true)}
        onCancel={() => setDraft({ ...blankDraft(), when: draft.when })}
        onSent={() => {
          // How it starts stays as it was picked; the words and the place are for the next one.
          setDraft((d) => ({ ...(d.editing ? blankDraft() : d), when: d.when, text: "", title: "", folder: undefined, editing: null }));
          setCheer((n) => n + 1);
        }}
      />

      <div id="tasks-list" role="tabpanel" aria-label={t("المهام")}>
        {modelsList.error && !modelsList.data && <LoadFailed className="mt-4" text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />}
        {noModel && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm" style={{ background: "var(--color-surface)" }}>
            <span className="min-w-48 flex-1">{t("أضف نموذج شغّال من صفحة النماذج، وبعدين ابدأ أول مهمة.")}</span>
            <Button variant="accent" onClick={() => navigate("/models")}>
              {t("روح للنماذج")}
            </Button>
          </div>
        )}

        {draft.when !== "now" ? (
          <ScheduleTiles key={draft.when} events={draft.when === "event"} onDraft={fill} />
        ) : tasksList.loading ? (
          <div className="mt-6 flex flex-col gap-2" aria-hidden>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[62px] !rounded-2xl" />
            ))}
          </div>
        ) : tasksList.error && !tasksList.data ? (
          <LoadFailed className="mt-6" text={t("ما قدرت أحمّل المهام.")} error={tasksList.error} onRetry={() => void tasksList.refresh()} />
        ) : tasks.length === 0 ? (
          <section>
            <h2 className="mb-3 mt-7 text-base font-bold">{t("أفكار للبداية")}</h2>
            <Ideas ideas={BUILTIN_TEMPLATES.map((x) => x.name)} Icon={TasksIcon} onPick={(i) => fill({ title: BUILTIN_TEMPLATES[i].name, text: BUILTIN_TEMPLATES[i].prompt })} />
          </section>
        ) : (
          <>
            {live.length > 0 && (
              <ul className="live-tasks">
                {live.map((task, i) => (
                  <LiveTask key={task.id} task={task} index={i} model={modelOf.get(task.model_id)} focused={i === cursor} watch={i < WATCHED} acts={acts} />
                ))}
              </ul>
            )}
            {tasks.length > live.length && (
              <section>
                <div className="mt-7 flex flex-wrap items-center gap-2">
                  <h2 className="me-auto text-base font-bold">{t("اللي خلص")}</h2>
                  <div className="on-page">
                    <Segments<Ended>
                      label={t("اللي خلص")}
                      value={ended}
                      onChange={(id) => {
                        setEnded(id);
                        setCursor(-1);
                      }}
                      options={[
                        { id: "all", label: t("الكل") },
                        { id: "ok", label: t("زبطت") },
                        { id: "bad", label: t("ما زبطت") },
                      ]}
                    />
                  </div>
                  <label className="find">
                    <SearchIcon className="h-4 w-4 shrink-0" />
                    <input
                      ref={searchRef}
                      value={search}
                      onChange={(e) => {
                        setSearch(e.currentTarget.value);
                        setCursor(-1);
                      }}
                      placeholder={t("دوّر")}
                      aria-label={t("دوّر بالمهام")}
                      dir={fieldDir(search)}
                    />
                    {search && (
                      <button type="button" onClick={() => setSearch("")} aria-label={t("مسح")}>
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </label>
                </div>
                {over.length === 0 ? (
                  <p className="py-12 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
                    {t("ما في مهام مطابقة.")}
                  </p>
                ) : (
                  days.map((group) => (
                    <div key={group.day}>
                      <h3 className="line-day">{group.day}</h3>
                      <ul className="lines">
                        {group.tasks.map((task, i) => {
                          const index = live.length + group.from + i;
                          return <DoneTask key={task.id} task={task} index={index} model={modelOf.get(task.model_id)} focused={index === cursor} acts={acts} />;
                        })}
                      </ul>
                    </div>
                  ))
                )}
                <div ref={end} aria-hidden />
              </section>
            )}
          </>
        )}
      </div>

      <PageDialog open={templates} onClose={() => setTemplates(false)} title={t("القوالب")}>
        <TemplatesPanel
          models={models}
          onUse={(seed) => {
            setTemplates(false);
            fill({ when: "now", editing: null, title: seed.title, text: seed.prompt, ...(seed.model_id ? { modelId: seed.model_id } : {}), ...(seed.working_dir ? { folder: seed.working_dir } : {}) });
          }}
        />
      </PageDialog>
    </div>
  );
}
