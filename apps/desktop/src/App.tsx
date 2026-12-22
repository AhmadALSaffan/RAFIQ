import { ForcedUpdate } from "./features/updates/ForcedUpdate";
import { lazy, Suspense, useEffect } from "react";
import { Toasts } from "./lib/toast";
import { Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { ContextMenuProvider } from "./components/ContextMenu";
import { BootGate } from "./components/BootGate";
import { TopProgress } from "./components/TopProgress";
import { FirstRun } from "./components/FirstRun";
import { WhatsNew } from "./features/updates/WhatsNew";
import { ChatPage } from "./features/chat";
import { NotFoundPage } from "./routes/NotFoundPage";
import { HomePage } from "./routes/HomePage";
import { page, preloadPages } from "./lib/page";
import { EngineLoading } from "./features/motion/EngineLoading";

// Home and the chats come with the window; every other page's code is fetched after it's up.
const TasksPage = page(() => import("./features/tasks/TasksPage").then((m) => m.TasksPage));
const TaskDetailPage = page(() => import("./features/tasks/TaskDetailPage").then((m) => m.TaskDetailPage));
const ModelsPage = page(() => import("./routes/ModelsPage").then((m) => m.ModelsPage));
const SettingsPage = page(() => import("./routes/SettingsPage").then((m) => m.SettingsPage));
const CreativePage = page(() => import("./routes/CreativePage").then((m) => m.CreativePage));
const DesignsPage = page(() => import("./routes/DesignsPage").then((m) => m.DesignsPage));
const WorkPage = page(() => import("./features/work").then((m) => m.WorkPage));
const IntegrationsPage = page(() => import("./routes/IntegrationsPage").then((m) => m.IntegrationsPage));
const MemoryPage = page(() => import("./routes/MemoryPage").then((m) => m.MemoryPage));
const CouncilPage = page(() => import("./routes/CouncilPage").then((m) => m.CouncilPage));
const ComparePage = page(() => import("./routes/ComparePage").then((m) => m.ComparePage));
const GuidePage = page(() => import("./routes/GuidePage").then((m) => m.GuidePage));
const AboutPage = page(() => import("./routes/AboutPage").then((m) => m.AboutPage));
const FeedbackPage = page(() => import("./routes/FeedbackPage").then((m) => m.FeedbackPage));

// These wait until they're opened: the motion engine (three.js, audio, video export), the
// design workspace and CodeMirror would otherwise sit in memory for someone who never goes there.
const NotesPage = page(() => import("./features/notes/NotesPage").then((m) => m.default));
const DesignWorkspace = page(() => import("./routes/DesignWorkspace").then((m) => m.DesignWorkspace));
const MotionPage = page(() => import("./routes/MotionPage").then((m) => m.MotionPage));
const MotionWorkspace = page(() => import("./routes/MotionWorkspace").then((m) => m.MotionWorkspace), <EngineLoading full />);
// Windows of their own.
const LiteNote = page(() => import("./features/notes/LiteNote").then((m) => m.default));
const QuickAsk = page(() => import("./routes/QuickAsk").then((m) => m.QuickAsk));

/** The main window, which fetches the usual pages while it's idle. */
function MainWindow() {
  useEffect(() => preloadPages([TasksPage, TaskDetailPage, CreativePage, DesignsPage, ModelsPage, SettingsPage, WorkPage, IntegrationsPage, MemoryPage, CouncilPage, ComparePage, GuidePage, AboutPage, FeedbackPage]), []);
  return <Shell />;
}

// The design-system sheet only exists in dev builds.
const DesignSystemPage = import.meta.env.DEV ? lazy(() => import("./routes/DesignSystemPage").then((m) => ({ default: m.DesignSystemPage }))) : null;

export function App() {
  return (
    <Toasts>
    <ContextMenuProvider>
      <TopProgress />
      <BootGate>
        <Routes>
          {/* The quick-ask window (global shortcut): no sidebar, just the box. */}
          <Route path="/quick" element={<QuickAsk />} />
          {/* Rafiq Lite: one Markdown file in a window of its own (opened from Windows). */}
          <Route path="/lite" element={<LiteNote />} />
          <Route element={<MainWindow />}>
            <Route index element={<HomePage />} />
            {/* One optional-param route so /chat → /chat/:id never remounts the page mid-stream. */}
            <Route path="/chat/:id?" element={<ChatPage />} />
            <Route path="/council" element={<CouncilPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/memory" element={<MemoryPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/tasks/:id" element={<TaskDetailPage />} />
            <Route path="/models" element={<ModelsPage />} />
            <Route path="/work" element={<WorkPage />} />
            <Route path="/create" element={<CreativePage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/designs" element={<DesignsPage />} />
            <Route path="/designs/:id" element={<DesignWorkspace />} />
            <Route path="/motion" element={<MotionPage />} />
            <Route path="/motion/:id" element={<MotionWorkspace />} />
            <Route path="/integrations" element={<IntegrationsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/feedback" element={<FeedbackPage />} />
            {DesignSystemPage && (
              <Route
                path="/design-system"
                element={
                  <Suspense fallback={null}>
                    <DesignSystemPage />
                  </Suspense>
                }
              />
            )}
            {/* Any address that leads nowhere. */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        {/* A new version must be installed before the app carries on. */}
        <ForcedUpdate />
        <FirstRun />
        <WhatsNew />
      </BootGate>
    </ContextMenuProvider>
    </Toasts>
  );
}
