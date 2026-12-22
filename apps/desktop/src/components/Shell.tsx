import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ChatIcon,
  HomeIcon,
  InboxIcon,
  HelpIcon,
  InfoIcon,
  LinkIcon,
  ModelsIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  PencilIcon,
  MovieIcon,
  SunIcon,
  TasksIcon,
  CouncilIcon,
  XIcon,
} from "./Icons";
import { CommandPalette, usePaletteShortcut } from "./CommandPalette";
import { useTheme } from "../lib/theme";
import { getRadioToday, getSettings, getTask, listSuggestions, quietly } from "../lib/api";
import { useCell, type Cell } from "../lib/cached";
import { designsCell, motionCell, tasksCell } from "../lib/lists";
import { chatsCell, useChatWatcher } from "../features/chat/chatStore";
import { offerText } from "../features/ambient/Suggestions";
import { closeTab, neighbourAfterClose, openTab, pruneTabs, tabFor, useTabs, type AppTab } from "../lib/tabs";
import { notify, syncBackground } from "../lib/background";
import { SCREEN_ASK_SHORTCUT, syncQuickAsk } from "../lib/quickAsk";
import type { TaskSummary } from "../lib/types";
import { easeOutExpo, snappy } from "../lib/motion";
import { ToastStack, type Toast } from "./Toasts";
import { Logo } from "./Logo";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { GuideDialog } from "./GuideDialog";
import { GlobeBackdrop } from "./agent/GlobeBackdrop";
import { useLayout } from "../lib/layout";
import { PageErrorBoundary } from "../routes/NotFoundPage";

import { t } from "../i18n";
import { useIssueNotices } from "../lib/issueNotices";
const navItems = [
  { to: "/", label: t("الرئيسية"), Icon: HomeIcon },
  { to: "/chat", label: t("المحادثات"), Icon: ChatIcon },
  { to: "/council", label: t("مجلس النماذج"), Icon: CouncilIcon },
  { to: "/tasks", label: t("المهام"), Icon: TasksIcon },
  // designs, motion and notes live behind one door: the creative hub
  { to: "/create", label: t("المركز الإبداعي"), Icon: SparkIcon },
  { to: "/work", label: t("شغلي"), Icon: InboxIcon },
  { to: "/models", label: t("النماذج"), Icon: ModelsIcon },
  { to: "/integrations", label: t("الربط"), Icon: LinkIcon },
];

/** The tabs take their titles from lists the pages keep fresh; they don't ask for more. */
const SHARED = { maxAge: 60_000 };

/** The sections the creative hub's rail button stands for. */
const CREATIVE = ["/create", "/designs", "/motion", "/notes"];

/** The slim rail's width — also where the chat's slide-over list starts. */
export const RAIL = 60;
/** The top bar's height (tabs). */
export const TOPBAR = 44;

/** Titles for the open tabs, from the lists the pages share (chatStore.ts, lists.ts), so a
 *  chat that just got its name shows it here at the same moment. */
function useTabTitles(tabs: AppTab[]): Map<string, string> {
  const chats = useCell(chatsCell, SHARED).data;
  const tasks = useCell(tasksCell, SHARED).data;
  const designs = useCell(designsCell, SHARED).data;
  const motions = useCell(motionCell, SHARED).data;
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    chats?.forEach((c) => map.set(`/chat/${c.id}`, c.title));
    tasks?.forEach((x) => map.set(`/tasks/${x.id}`, x.title));
    designs?.forEach((d) => map.set(`/designs/${d.id}`, d.title));
    motions?.forEach((m) => map.set(`/motion/${m.id}`, m.title));
    return map;
  }, [chats, tasks, designs, motions]);

  // A tab the list doesn't know is either brand new or deleted: the list is asked again, and
  // the tab goes away if it still isn't there.
  const unknown = tabs.filter((tab) => !titles.has(tab.path)).map((tab) => `${tab.kind} ${tab.path}`).join("|");
  useEffect(() => {
    if (!unknown) return;
    let alive = true;
    const kinds = new Set(unknown.split("|").map((x) => x.split(" ")[0]));
    for (const kind of kinds) {
      const source: Cell<{ id: string }[]> = (kind === "chat" ? chatsCell : kind === "task" ? tasksCell : kind === "motion" ? motionCell : designsCell) as never;
      source
        .refresh()
        .then((list) => {
          if (alive) pruneTabs((tab) => tab.kind !== kind || list.some((x) => tab.path.endsWith(`/${x.id}`)));
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [unknown]);
  return titles;
}

const NO_TASKS: TaskSummary[] = [];

/** Polls the task list app-wide: drives the nav lamp/badge and raises toasts for tasks that
 *  need approval or just finished — tasks the chat starts run in the background, so the user
 *  might be anywhere when they need attention. */
function useTaskWatcher(currentPath: string, navigate: (to: string) => void) {
  const [tasks, setTasks] = useState<TaskSummary[]>(NO_TASKS);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const previous = useRef<Map<string, TaskSummary> | null>(null);
  const seen = useRef<TaskSummary[] | null>(null);
  const dismissed = useRef(new Set<string>());
  const pathRef = useRef(currentPath);
  pathRef.current = currentPath;

  useEffect(() => {
    let alive = true;
    const check = async () => {
      let list: TaskSummary[];
      try {
        list = await quietly(() => tasksCell.refresh());
      } catch {
        return;
      }
      // The same list as last time: nothing to say, nothing to draw.
      if (!alive || list === seen.current) return;
      seen.current = list;
      setTasks(list);

      const before = previous.current;
      previous.current = new Map(list.map((t) => [t.id, t]));
      if (!before) return; // first load: don't toast history

      // Rafiq may be hidden in the tray: say it with a Windows notification too.
      for (const task of list) {
        const old = before.get(task.id);
        if (task.needs_approval && !old?.needs_approval) void notify(t("رفيق بدّه إذنك"), task.title);
        if (old && old.status !== task.status && (task.status === "completed" || task.status === "failed")) {
          // A trigger's result is the point (a translation, a reminder): it goes in the notification.
          if (task.status === "completed" && task.origin?.trigger) void notifyResult(task);
          else void notify(task.status === "completed" ? t("خلصت مهمة") : t("مهمة ما نجحت"), task.title);
        }
      }

      setToasts((prev) => {
        let next = prev.filter((t) => {
          // Approval toasts disappear once the approval is handled (or the task is gone).
          if (t.tone !== "approval") return true;
          const task = list.find((x) => `approval-${x.id}` === t.id);
          return Boolean(task?.needs_approval);
        });
        for (const task of list) {
          const old = before.get(task.id);
          // Its card on the tasks page says it already.
          const onPage = pathRef.current === `/tasks/${task.id}` || pathRef.current === "/tasks";
          const approvalId = `approval-${task.id}`;
          if (task.needs_approval && !onPage && !dismissed.current.has(approvalId) && !next.some((t) => t.id === approvalId)) {
            next = [...next, { id: approvalId, tone: "approval", title: t("رفيق بدّه إذنك"), body: task.title, actionLabel: t("افتح المهمة"), onAction: () => navigate(`/tasks/${task.id}`) }];
          }
          if (old && old.status !== task.status && !onPage && (task.status === "completed" || task.status === "failed")) {
            const id = `done-${task.id}`;
            next = [
              ...next.filter((t) => t.id !== id),
              {
                id,
                tone: task.status === "completed" ? "success" : "danger",
                title: task.status === "completed" ? t("خلصت مهمة") : t("مهمة ما نجحت"),
                body: task.title,
                actionLabel: t("عرض"),
                onAction: () => navigate(`/tasks/${task.id}`),
              },
            ];
            setTimeout(() => setToasts((cur) => cur.filter((t) => t.id !== id)), 6000);
          }
        }
        return next;
      });
    };
    check();
    const id = setInterval(check, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [navigate]);

  const dismiss = (id: string) => {
    dismissed.current.add(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return {
    running: tasks.some((t) => t.status === "running" || t.status === "pending"),
    queued: tasks.filter((t) => t.status === "queued").length,
    approvals: tasks.filter((t) => t.needs_approval).length,
    toasts,
    dismiss,
  };
}

/** A finished trigger task's last words, as a Windows notification. */
async function notifyResult(task: TaskSummary) {
  const detail = await getTask(task.id).catch(() => undefined);
  const last = [...(detail?.events ?? [])].reverse().find((e) => e.type === "message");
  const text = last && last.type === "message" ? last.text.replace(/[*_`#>]/g, "").trim() : "";
  await notify(task.title, text ? (text.length > 240 ? `${text.slice(0, 239)}…` : text) : t("خلصت مهمة"));
}

/** Every chat, task or design the user opens gets a tab along the top. On its own, so a title
 *  that changes doesn't draw the whole window again. */
function TabStrip({ path, navigate }: { path: string; navigate: (to: string) => void }) {
  const tabs = useTabs();
  const titles = useTabTitles(tabs);
  useEffect(() => {
    const tab = tabFor(path);
    if (tab) openTab(tab);
  }, [path]);
  const activeTab = tabFor(path)?.path ?? null;
  function close(tab: AppTab) {
    if (tab.path === activeTab) navigate(neighbourAfterClose(tabs, tab.path));
    closeTab(tab.path);
  }
  return (
    <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label={t("التبويبات")} style={{ scrollbarWidth: "none" }}>
      <AnimatePresence initial={false}>
        {tabs.map((tab) => {
          const active = tab.path === activeTab;
          const title = titles.get(tab.path) ?? (tab.kind === "chat" ? t("محادثة") : tab.kind === "task" ? t("مهمة") : tab.kind === "motion" ? t("موشن") : t("تصميم"));
          const Icon = tab.kind === "chat" ? ChatIcon : tab.kind === "task" ? TasksIcon : tab.kind === "motion" ? MovieIcon : SparkIcon;
          return (
            <motion.div
              key={tab.path}
              layout="position"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
              transition={snappy}
              className="group relative flex max-w-[200px] shrink-0 items-center rounded-lg"
              onAuxClick={(e) => e.button === 1 && close(tab)}
            >
              {active && (
                <motion.span layoutId="tab-active" className="absolute inset-0 rounded-lg" style={{ background: "var(--color-surface)" }} transition={snappy} />
              )}
              <button
                onClick={() => navigate(tab.path)}
                className="relative flex min-w-0 items-center gap-1.5 py-1.5 ps-2.5 pe-1 text-xs"
                style={{ color: active ? "var(--color-ink)" : "var(--color-ink-muted)", fontWeight: active ? 500 : 400 }}
                title={title}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate" dir="auto">
                  {title}
                </span>
              </button>
              <button
                onClick={() => close(tab)}
                aria-label={t("سكّر التبويب")}
                title={t("سكّر التبويب")}
                className={`relative me-1 rounded p-0.5 transition-opacity hover:bg-[var(--color-surface-2)] ${active ? "opacity-70" : "opacity-0 group-hover:opacity-70 focus-visible:opacity-70"}`}
              >
                <XIcon className="h-3 w-3" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
      <button
        onClick={() => navigate("/chat")}
        aria-label={t("محادثة جديدة")}
        title={t("محادثة جديدة")}
        className="shrink-0 rounded-[8px] p-1.5 transition-colors hover:bg-[var(--color-surface)]"
        style={{ color: "var(--color-ink-muted)" }}
      >
        <PlusIcon className="h-4 w-4" />
      </button>
    </nav>
  );
}

/** Says when a reply nobody is watching has finished. Draws nothing. */
function ChatWatcher({ navigate }: { navigate: (to: string) => void }) {
  useChatWatcher(navigate);
  return null;
}

export function Shell() {
  const { theme, toggle } = useTheme();
  const layout = useLayout();
  // The globe scales with the window, so a narrow one isn't all globe.
  const [globeSize, setGlobeSize] = useState(() => Math.round(Math.min(720, Math.max(320, window.innerWidth * 0.38))));
  useEffect(() => {
    const fit = () => setGlobeSize(Math.round(Math.min(720, Math.max(320, window.innerWidth * 0.38))));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const location = useLocation();
  // `useNavigate` hands out a new function on every page; what listens for the whole life of
  // the app keeps one.
  const latestNavigate = useRef<(to: string) => void>(() => undefined);
  const moved = useNavigate();
  useLayoutEffect(() => {
    latestNavigate.current = (to) => void moved(to);
  });
  const navigate = useCallback((to: string) => latestNavigate.current(to), []);
  const { running, queued, approvals, toasts, dismiss } = useTaskWatcher(location.pathname, navigate);
  const unreadNotices = useIssueNotices(navigate);

  // The tray, close-to-tray and the quick-ask shortcut follow the saved settings from the
  // first moment — the main window loads even when Rafiq starts hidden in the tray.
  useEffect(() => {
    getSettings()
      .then((s) => {
        void syncBackground(s.run_in_background ?? true);
        void syncQuickAsk(s.quick_ask_shortcut ?? null, s.quick_ask_selection ?? true, s.screen_ask_shortcut === undefined ? SCREEN_ASK_SHORTCUT : s.screen_ask_shortcut);
      })
      .catch(() => undefined);
  }, []);

  // Rafiq may be hidden in the tray: today's radio and a new offer say so with a notification,
  // once each. A plain local request every couple of minutes.
  useEffect(() => {
    const told = (key: string) => {
      try {
        if (localStorage.getItem(key)) return true;
        localStorage.setItem(key, "1");
      } catch {
        return true; // without storage it would repeat every time: stay quiet
      }
      return false;
    };
    const look = async () => {
      const radio = await quietly(() => getRadioToday()).catch(() => null);
      if (radio?.episode?.script && !radio.episode.heard_at && !told(`rafiq-radio-told-${radio.episode.day}`)) {
        void notify(t("راديو الصبح"), t("حلقة اليوم جاهزة"));
      }
      const offers = await quietly(() => listSuggestions()).catch(() => []);
      for (const offer of offers) {
        if (!told(`rafiq-offer-told-${offer.id}`)) void notify(t("رفيق لاحظ شي"), offerText(offer));
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), 120_000);
    return () => window.clearInterval(timer);
  }, []);

  // "Open in Rafiq" from the quick-ask box lands here.
  useEffect(() => {
    let off: (() => void) | undefined;
    void (async () => {
      const { isTauri } = await import("@tauri-apps/api/core");
      if (!isTauri()) return;
      const { listen } = await import("@tauri-apps/api/event");
      off = await listen<string>("rafiq://navigate", (event) => navigate(event.payload));
      // Started to open a Markdown file ("Open with → Rafiq"): straight to the notes page.
      const { invoke } = await import("@tauri-apps/api/core");
      const route = await invoke<string | null>("take_launch_file").catch(() => null);
      if (route) navigate(route);
    })();
    return () => off?.();
  }, [navigate]);
  const section = "/" + (location.pathname.split("/")[1] ?? "");
  // Chat and the design workspace fill the window and scroll their own panes.
  // Home fills its foot with the latest work: the globe behind it would only be in the way.
  const globeHidden = location.pathname === "/";
  const fullHeight = section === "/chat" || section === "/notes" || location.pathname === "/create" || section === "/work" || /^\/(designs|motion)\/.+/.test(location.pathname);

  // Ctrl+K from anywhere; any page change closes it.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const togglePalette = useCallback(() => setPaletteOpen((o) => !o), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  usePaletteShortcut(togglePalette);
  useEffect(() => setPaletteOpen(false), [location.pathname]);

  // The pages share one scrolling box: a new page starts at its top, and going back returns
  // to where that page was.
  const mainRef = useRef<HTMLElement>(null);
  const scrolled = useRef(new Map<string, number>());
  const cameBack = useNavigationType() === "POP";
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (main) main.scrollTop = cameBack ? (scrolled.current.get(location.pathname) ?? 0) : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page changes
  }, [location.pathname]);

  const railButton = "relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors";

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full flex-col">
        {/* Tabs along the top, like a browser. */}
        <header className="flex h-11 shrink-0 items-center gap-1 border-b ps-3 pe-2" style={{ borderColor: "var(--color-border)" }}>
          <div className="relative isolate me-2 flex items-center gap-2">
            <motion.div initial={{ scale: 0.6, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ duration: 0.6, ease: easeOutExpo }}>
              <Logo className="h-6 w-6" />
            </motion.div>
            <AnimatePresence>
              {running && (
                <motion.span
                  key="glow"
                  className="loop-glow pointer-events-none absolute start-0 top-0 h-6 w-6 rounded-md"
                  exit={{ opacity: 0 }}
                  style={{ background: "var(--color-accent)", zIndex: -1 }}
                />
              )}
            </AnimatePresence>
            <span className="text-[15px] font-extrabold" style={{ fontFamily: "var(--font-display)" }}>
              {t("رفيق")}
            </span>
          </div>

          <TabStrip path={location.pathname} navigate={navigate} />

          <button
            onClick={() => setPaletteOpen(true)}
            aria-label={t("ابحث بكل شي")}
            className="flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--color-surface)]"
            style={{ color: "var(--color-ink-muted)" }}
          >
            <SearchIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("ابحث بكل شي")}</span>
            <kbd className="num rounded border px-1 text-[10px]" style={{ borderColor: "var(--color-border)" }} dir="ltr">
              Ctrl K
            </kbd>
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* The slim rail: pages, the workspace, and the few things always at hand. */}
          <nav className="flex shrink-0 flex-col items-center gap-1 border-e py-3" style={{ width: RAIL, borderColor: "var(--color-border)" }} aria-label={t("الصفحات")}>
            <div className="w-10">
              <WorkspaceSwitcher collapsed />
            </div>
            {navItems.map(({ to, label, Icon }) => {
              const active = to === "/" ? location.pathname === "/" : to === "/create" ? CREATIVE.includes(section) : section === to;
              return (
                <NavLink key={to} to={to} className={railButton} style={{ color: active ? "var(--color-ink)" : "var(--color-ink-muted)" }} title={label} aria-label={label}>
                  {active && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--color-surface)" }} transition={snappy} />}
                  <Icon className="relative h-5 w-5" />
                  {to === "/tasks" && (
                    <AnimatePresence>
                      {queued > 0 && (
                        <motion.span
                          key="queued"
                          initial={{ scale: 0, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0, opacity: 0 }}
                          transition={snappy}
                          className="num absolute -top-0.5 -end-0.5 min-w-4 rounded-[8px] px-1 text-center text-[10px] font-medium"
                          style={{ background: "var(--color-inverse)", color: "var(--color-on-inverse)" }}
                          title={t("{0} بالدور", { 0: queued })}
                        >
                          {queued}
                        </motion.span>
                      )}
                      {(running || approvals > 0) && (
                        <motion.span
                          key="lamp"
                          className="loop-beat absolute bottom-1 h-1.5 w-1.5 rounded-[8px]"
                          style={{
                            background: approvals > 0 ? "var(--color-pending)" : "var(--color-accent)",
                            animationDuration: approvals > 0 ? "0.9s" : undefined,
                            ["--loop-to" as string]: approvals > 0 ? 1.7 : 1.35,
                          }}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          title={approvals > 0 ? t("في مهمة بدها إذنك") : t("في مهمة شغّالة")}
                        />
                      )}
                    </AnimatePresence>
                  )}
                  {to === "/work" && (
                    <AnimatePresence>
                      {unreadNotices > 0 && (
                        <motion.span
                          key="notices"
                          initial={{ scale: 0, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0, opacity: 0 }}
                          transition={snappy}
                          className="num absolute -top-0.5 -end-0.5 min-w-4 rounded-[8px] px-1 text-center text-[10px] font-medium"
                          style={{ background: "var(--color-accent)", color: "var(--color-on-accent, #fff)" }}
                          title={t("{0} تنبيه ما انقرا", { 0: unreadNotices })}
                        >
                          {unreadNotices > 99 ? "99+" : unreadNotices}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  )}
                </NavLink>
              );
            })}

            <div className="mt-auto flex flex-col items-center gap-1">
              <motion.button
                onClick={toggle}
                whileTap={{ scale: 0.92 }}
                className={`${railButton} hover:bg-[var(--color-surface)]`}
                style={{ color: "var(--color-ink-muted)" }}
                title={theme === "dark" ? t("وضع فاتح") : t("وضع غامق")}
                aria-label={theme === "dark" ? t("وضع فاتح") : t("وضع غامق")}
              >
                <AnimatePresence initial={false} mode="wait">
                  <motion.span
                    key={theme}
                    initial={{ rotate: -90, opacity: 0, scale: 0.6 }}
                    animate={{ rotate: 0, opacity: 1, scale: 1 }}
                    exit={{ rotate: 90, opacity: 0, scale: 0.6 }}
                    transition={{ duration: 0.22, ease: easeOutExpo }}
                  >
                    {theme === "dark" ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
              {[
                { to: "/settings", label: t("الإعدادات"), Icon: SettingsIcon },
                { to: "/guide", label: t("كيف بيشتغل رفيق"), Icon: HelpIcon },
                { to: "/feedback", label: t("اقتراحاتك"), Icon: PencilIcon },
                { to: "/about", label: t("من نحن"), Icon: InfoIcon },
              ].map(({ to, label, Icon }) => {
                const active = section === to;
                return (
                  <NavLink key={to} to={to} className={railButton} style={{ color: active ? "var(--color-ink)" : "var(--color-ink-muted)" }} title={label} aria-label={label}>
                    {active && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--color-surface)" }} transition={snappy} />}
                    <Icon className="relative h-5 w-5" />
                  </NavLink>
                );
              })}
            </div>
          </nav>

          <main
            ref={mainRef}
            onScroll={(e) => {
              if (e.target === e.currentTarget) scrolled.current.set(location.pathname, e.currentTarget.scrollTop);
            }}
            className={`relative min-w-0 flex-1 ${fullHeight ? "overflow-hidden" : "overflow-y-auto overflow-x-hidden overscroll-x-none"}`}
          >
            {/* The globe behind the pages. The full-height workspaces and Home cover it: there it's hidden
                and stops drawing, but stays built for the next page. */}
            {layout.globe && (
              <div
                aria-hidden
                className="pointer-events-none fixed z-0"
                style={{ opacity: theme === "dark" ? 0.75 : 0.6, bottom: -globeSize * 0.28, insetInlineEnd: -globeSize * 0.22, visibility: fullHeight || globeHidden ? "hidden" : undefined }}
              >
                <GlobeBackdrop dark={theme === "dark"} size={globeSize} paused={fullHeight || globeHidden} />
              </div>
            )}
            <motion.div
              // Chat keeps one instance across /chat → /chat/:id so a reply streaming into a
              // just-created conversation isn't torn down by the route change.
              key={section === "/chat" ? section : location.pathname}
              className={fullHeight ? "relative z-[1] h-full" : "relative z-[1]"}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: easeOutExpo }}
            >
              {/* A page that throws shows what went wrong; moving to another page clears it. */}
              <PageErrorBoundary resetOn={location.pathname}>
                <Outlet />
              </PageErrorBoundary>
            </motion.div>
          </main>
        </div>
      </div>
      <ChatWatcher navigate={navigate} />
      <ToastStack toasts={toasts} onDismiss={dismiss} />
      <CommandPalette open={paletteOpen} onClose={closePalette} theme={theme} onToggleTheme={toggle} />
      <GuideDialog />
    </MotionConfig>
  );
}
