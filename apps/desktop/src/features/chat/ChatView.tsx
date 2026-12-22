/**
 * One conversation on screen: its header, its messages, the box under them, and the commands
 * behind `/`. The conversation itself — sending, following a reply, retrying — is a
 * `ChatSession` (session.ts); rendering of messages is `Transcript.tsx`, the box `Composer.tsx`.
 *
 * It's built anew for each chat (keyed by the session), so nothing of one chat's state can
 * show up in another. The words of a reply being written don't pass through here: only
 * `LiveReply` hears them.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { createChat, exportChat as exportChatFile, forkChat, saveTemplate, summarizeChat, updateChatSettings, warmChat } from "../../lib/api";
import type { ChatMessage, ReplySettings, TrackerIssue } from "../../lib/types";
import { canPickNatively, pickFolder } from "../../lib/folders";
import { ACTIVITY_MAX, ACTIVITY_MIN, DEFAULT_LAYOUT, READING_WIDTHS, setLayout, useLayout } from "../../lib/layout";
import { takeChatMessage, type ChatSend } from "../../lib/handoff";
import { easeOutExpo, snappy } from "../../lib/motion";
import { usePageMenu, type MenuEntry } from "../../components/ContextMenu";
import { Resizer } from "../../components/Resizer";
import { DoneDialog, type CommandDef } from "../../components/ComposerMenus";
import { chatToMarkdown, ExportDialog, HelpDialog, RenameDialog, ReplyConfigDialog, saveTextFile } from "../../components/ChatCommands";
import { PromptLibraryDialog, SavePromptDialog } from "./prompts";
import { BookmarksMenu } from "./bookmarks";
import { useWorkspaces } from "../../lib/workspace";
import { useCell } from "../../lib/cached";
import { integrationsCell, modelsCell, skillsCell } from "../../lib/lists";
import { notify } from "../../lib/toast";
import { DropZone, useUploads } from "../../components/Attachments";
import { FolderChip } from "../../components/FolderPicker";
import { AlertIcon, ArchiveIcon, ArrowDownIcon, ChatIcon, CompressIcon, FileIcon, MaximizeIcon, RefreshIcon, SparkIcon, TerminalIcon, XIcon } from "../../components/Icons";
import { Bump, NumberFlow } from "../../components/MotionKit";
import { TokenText } from "../../components/TokenText";
import { Skeleton } from "../../components/easy/skeleton";
import { FoldThoughts } from "../../components/agent/thoughts";
import { permissionLabelOf, type PermissionAnswer } from "../../lib/permissions";
import { t } from "../../i18n";
import { Composer } from "./Composer";
import { ActivityPanel, collectActivity, type ActivityTab } from "./ActivityPanel";
import { LiveReply, startsNewDay, TranscriptRow, Welcome, type RowActions } from "./Transcript";
import { earlierStart, firstStart, NEAR_TOP, openingStart, startIncluding } from "./transcriptWindow";
import { DEFAULT_REPLY_SETTINGS, rememberEffort, rememberModel, savedEffort, savedModel } from "./constants";
import { VoiceConversation } from "./VoiceConversation";
import { ASK_STRONG_EVENT } from "./ReplyExtras";
import { archiveChat, moveChatFolder, patchChat, pinChat, rememberChat, renameChatTo, useChatSummary } from "./chatStore";
import { AskDock } from "./AskDock";
import { WorkOrb } from "./WorkOrb";
import { useLiveActive, useLiveSteps } from "./liveDraft";
import { textOf } from "./draft";
import { isStored, type ChatError, type ChatSession } from "./session";
import { addUnsent, readUnsent, writeUnsent } from "./unsent";

const complain = (title: string, e?: unknown) =>
  notify({ type: "error", title, description: e instanceof Error && e.message !== title ? e.message : undefined });
const done = (title: string) => notify({ type: "success", title });

/** Chats whose "it's getting long" line was closed. */
const HUSHED = "rafiq-chat-long-ok";
function hushed(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(HUSHED) ?? "[]") as unknown;
    return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function hush(id: string): void {
  try {
    localStorage.setItem(HUSHED, JSON.stringify([...hushed(), id].slice(-200)));
  } catch {
    // it comes back next time
  }
}

export interface ChatViewProps {
  session: ChatSession;
  /** The chat in the address: it has the full header, and answers the address's parameters. */
  main?: boolean;
  /** Other chats are on screen beside it. */
  shared?: boolean;
  /** A message to send as soon as a model is ready (written on the home screen). */
  handoff?: ChatSend | null;
  listHidden?: boolean;
  onOpenList?: () => void;
  /** The chat is gone from the agent. */
  onMissing?: () => void;
  /** Set on a chat beside the main one: its small header closes it. */
  onClosePane?: () => void;
  headerEnd?: React.ReactNode;
  // What a host page (designs, motion) adds: see EmbeddedChatProps.
  autoSend?: string;
  onReplyDone?: () => void;
  sendRequest?: { id: number; text: string } | null;
  onHostCommand?: (id: string) => boolean;
  replyFooter?: (message: ChatMessage) => React.ReactNode;
  onDraftText?: (text: string | null) => void;
}

/** The side panel opens by itself only when this much is left to share. */
const PANEL_ROOM = 760;

export function ChatView({
  session,
  main = false,
  shared = false,
  handoff = null,
  listHidden = false,
  onOpenList,
  onMissing,
  onClosePane,
  headerEnd,
  autoSend,
  onReplyDone,
  sendRequest,
  onHostCommand,
  replyFooter,
  onDraftText,
}: ChatViewProps) {
  const { messages, loaded, missing, streaming, error, queue, editing, writer, picked, folder: newFolder } = useSyncExternalStore(session.subscribe, session.get);
  const { mode, id: chatId } = session;
  const navigate = useNavigate();
  const layout = useLayout();
  const reading = READING_WIDTHS[layout.reading];
  const { current: workspace, currentId: workspaceId } = useWorkspaces();
  const chat = useChatSummary(chatId);
  const { data: models, error: modelsError, refresh: reloadModels } = useCell(modelsCell);
  const { data: integrations } = useCell(integrationsCell, { maxAge: 60_000 });
  const { data: skills } = useCell(skillsCell, { maxAge: 60_000 });
  const uploads = useUploads(session.key);
  const folder = chatId ? (chat?.working_dir ?? null) : newFolder;

  useEffect(() => session.watch(), [session]);
  const missingRef = useRef(onMissing);
  missingRef.current = onMissing;
  useEffect(() => {
    if (missing) missingRef.current?.();
  }, [missing]);

  // ── The model ─────────────────────────────────────────────────────────────────────────
  const usable = useMemo(() => (models ?? []).filter((m) => m.verify_ok !== false), [models]);
  const modelId = useMemo(() => {
    const wanted = chatId ? [picked, chat?.model_id, savedModel()] : [picked, workspace?.model_id, savedModel()];
    return wanted.find((id) => id && usable.some((m) => m.id === id)) ?? usable[0]?.id ?? "";
  }, [usable, chatId, picked, chat?.model_id, workspace?.model_id]);
  const byId = useMemo(() => new Map((models ?? []).map((m) => [m.id, m])), [models]);
  const [newEffort, setNewEffort] = useState(savedEffort);

  useLayoutEffect(() => {
    // Until the chat's own model is known, sending would go to another one.
    session.model = chatId && !loaded ? "" : modelId;
    session.create = async () => {
      const made = await createChat(modelId, session.get().folder ?? workspace?.working_dir ?? null, workspaceId);
      // The reasoning level picked before the chat existed (here or on Home) is its first setting.
      const effort = savedEffort();
      if (!effort) return made;
      const updated = await updateChatSettings(made.id, { ...(made.settings ?? DEFAULT_REPLY_SETTINGS), reasoning_effort: effort }).catch(() => null);
      return updated ? { ...made, settings: updated.settings } : made;
    };
  });

  function pickModel(id: string) {
    session.put({ picked: id });
    rememberModel(id);
  }

  async function changeFolder(path: string | null) {
    if (session.id) await moveChatFolder(session.id, path);
    else session.put({ folder: path });
  }

  // ── What's sent without the user typing it here ───────────────────────────────────────
  useEffect(() => {
    if (!main) return;
    // Words brought from another page (an issue, a note) wait in the box.
    const brought = takeChatMessage();
    if (brought) addUnsent(session.key, brought);
  }, [main, session]);

  const [focus, setFocus] = useState(0);
  useEffect(() => {
    if (!handoff || session.kicked || session.id || !usable.length) return;
    session.kicked = true;
    session.put({ picked: usable.some((m) => m.id === handoff.model) ? handoff.model : null, folder: handoff.folder ?? null });
    if (handoff.model && usable.some((m) => m.id === handoff.model)) session.model = handoff.model;
    // Something half-written in the new-chat box stays there, for the next one.
    const waiting = readUnsent("new");
    writeUnsent("new", "");
    const off = session.onCreated(() => {
      off();
      addUnsent("new", waiting);
    });
    void session.send(handoff.text, handoff.attachments ?? []).then(() => {
      if (!session.id) addUnsent("new", waiting);
    });
  }, [handoff, session, usable]);

  useEffect(() => {
    // Waits for the model list too: nothing can be sent before a model is picked.
    if (!autoSend || !modelId || !loaded || session.kicked || streaming || messages.length) return;
    session.kicked = true;
    void session.send(autoSend);
  }, [autoSend, modelId, loaded, streaming, messages.length, session]);

  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (!sendRequest || asked.current === sendRequest.id || !modelId || !loaded) return;
    asked.current = sendRequest.id;
    void session.send(sendRequest.text);
  }, [sendRequest, modelId, loaded, session]);

  // A model on this computer reads its prompt slowly (a few dozen tokens a second on some
  // cards): have it read this chat ahead, so the reply starts as soon as it's sent. The agent
  // skips cloud models and anything it read a moment ago (core/warm.py).
  const provider = byId.get(modelId)?.provider;
  useEffect(() => {
    if (!modelId || streaming || !loaded || (provider !== "ollama" && provider !== "lm_studio")) return;
    const timer = window.setTimeout(() => {
      void warmChat({ model_id: modelId, chat_id: chatId, working_dir: chatId ? null : folder, workspace_id: workspaceId ?? null });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [modelId, provider, chatId, folder, workspaceId, streaming, loaded, messages.length]);

  // ── The host page listens ─────────────────────────────────────────────────────────────
  const host = useRef({ onReplyDone, onDraftText, replyFooter });
  useLayoutEffect(() => {
    host.current = { onReplyDone, onDraftText, replyFooter };
  });
  useEffect(() => session.onDone(() => host.current.onReplyDone?.()), [session]);
  const wantsText = Boolean(onDraftText);
  useEffect(() => {
    if (!wantsText) return;
    let last: string | null | undefined;
    const tell = () => {
      const draft = session.live.get();
      const text = draft ? textOf(draft.parts) : null;
      if (text !== last) host.current.onDraftText?.((last = text));
    };
    tell();
    return session.live.subscribe(tell);
  }, [session, wantsText]);

  // ── The side panel: files the model wrote and commands it ran, in this chat ───────────
  const live = useLiveActive(session.live);
  const steps = useLiveSteps(session.live);
  const savedParts = useMemo(() => messages.flatMap((m) => (m.role === "assistant" ? (m.parts ?? []) : [])), [messages]);
  const activity = useMemo(() => collectActivity(steps.length ? [...savedParts, ...steps] : savedParts), [savedParts, steps]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<ActivityTab>("files");
  const [landed, setLanded] = useState<string | null>(null);
  // It opens by itself the first time something lands in a chat — until the user closes it.
  const panelClosedByUser = useRef(false);
  const seenActivity = useRef<{ files: number; commands: number } | null>(null);
  useEffect(() => {
    if (!main) return;
    const seen = seenActivity.current;
    seenActivity.current = { files: activity.files.length, commands: activity.commands.length };
    // What was here before the reply started is nothing new.
    if (!seen || !steps.length) return;
    const newFile = activity.files.length > seen.files;
    // Not where it would squeeze the chat to a strip.
    const room = (root.current?.clientWidth ?? 0) >= PANEL_ROOM;
    if ((newFile || activity.commands.length > seen.commands) && !panelClosedByUser.current && room) {
      setPanelTab(newFile ? "files" : "commands");
      setPanelOpen(true);
    } else if (newFile) {
      // The panel stays closed as the user left it: the file's name slides into its button instead.
      setLanded(activity.files[0]?.path.split("/").pop() ?? null);
    }
  }, [main, activity, steps]);
  useEffect(() => {
    if (!landed) return;
    const timer = window.setTimeout(() => setLanded(null), 2200);
    return () => window.clearTimeout(timer);
  }, [landed]);
  const activityCount = activity.files.length + activity.commands.length;

  // ── Scrolling ─────────────────────────────────────────────────────────────────────────
  // Following the reply as it grows. Only the *user* decides whether we follow: scrolling up
  // (wheel, keys, dragging) stops it at once, reaching the very bottom again resumes it. Our
  // own scrolls are recognised and ignored — otherwise, while text streams in, the smooth
  // wheel scroll and the snap back to the bottom fight each other and the view shakes.
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const ownScrollTop = useRef<number | null>(null);
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    ownScrollTop.current = el.scrollTop;
  }, []);
  const unstick = useCallback(() => {
    // Everything fits: there is nowhere to scroll away to.
    const el = scrollRef.current;
    if (!el || el.scrollHeight <= el.clientHeight + 1) return;
    stick.current = false;
    setAtBottom(false);
  }, []);
  const follow = useCallback(() => {
    stick.current = true;
    setAtBottom(true);
    scrollToBottom();
  }, [scrollToBottom]);

  // Long chats draw only their latest messages (transcriptWindow.ts): the last few in the first
  // frame, then the rest of the window. Later messages join at the bottom.
  const [win, setWin] = useState<number | null>(() => (session.id ? null : 0));
  const start = win === null ? openingStart(messages.length) : Math.min(win, messages.length);
  useEffect(() => {
    if (win !== null || !loaded) return;
    // Two frames on, the first messages are painted and the rest can take its time.
    const timer = window.setTimeout(() => {
      growFrom.current = heightNow();
      setWin(firstStart(session.get().messages.length));
    }, 60);
    return () => window.clearTimeout(timer);
  }, [win, loaded, session]);

  // Adding older messages above the reader must not move what they're reading: remember
  // the height before, and push the scroll down by exactly what was added.
  const growFrom = useRef<{ height: number; top: number } | null>(null);
  const heightNow = () => {
    const el = scrollRef.current;
    return el ? { height: el.scrollHeight, top: el.scrollTop } : null;
  };
  const showEarlier = useCallback(() => {
    if (start === 0 || win === null || growFrom.current) return;
    growFrom.current = heightNow();
    setWin(earlierStart(start));
  }, [start, win]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const from = growFrom.current;
    growFrom.current = null;
    if (!el || !from) return;
    el.scrollTop = from.top + (el.scrollHeight - from.height);
    ownScrollTop.current = el.scrollTop;
  }, [start]);
  // A window that doesn't fill the screen can't be scrolled up to ask for more.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && start > 0 && loaded && el.scrollHeight <= el.clientHeight + NEAR_TOP) showEarlier();
  }, [start, loaded, messages.length, showEarlier]);

  const onChatScroll = useCallback(
    (el: HTMLDivElement) => {
      if (el.scrollTop < NEAR_TOP) showEarlier();
      if (ownScrollTop.current !== null && Math.abs(el.scrollTop - ownScrollTop.current) < 2) return;
      ownScrollTop.current = null;
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      stick.current = bottom;
      setAtBottom(bottom);
    },
    [showEarlier],
  );
  useLayoutEffect(() => {
    if (stick.current) scrollToBottom();
  }, [messages, live, scrollToBottom]);
  // Words arriving, cards opening, images loading, the box growing: the bottom stays in view.
  useEffect(() => {
    const content = contentRef.current;
    const view = scrollRef.current;
    if (!content || !view || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stick.current) scrollToBottom();
    });
    observer.observe(content);
    observer.observe(view);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  // ── What the address asks for ─────────────────────────────────────────────────────────
  // `?m=<message>` (a search result), `?prompt=<id>` (the palette), `?voice=1` (the radio):
  // each is taken once and leaves the address, so going back doesn't do it again.
  const [searchParams, setSearchParams] = useSearchParams();
  const [jump, setJump] = useState<string | null>(null);
  const [promptsOpen, setPromptsOpen] = useState<{ id: string | null } | null>(null);
  const [voice, setVoice] = useState(false);
  useEffect(() => {
    if (!main) return;
    const message = searchParams.get("m");
    const prompt = searchParams.get("prompt");
    const talk = searchParams.get("voice");
    if (!message && !prompt && !talk) return;
    if (message) setJump(message);
    if (prompt) setPromptsOpen({ id: prompt });
    if (talk) setVoice(true);
    setSearchParams(
      (params) => {
        for (const key of ["m", "prompt", "voice"]) params.delete(key);
        return params;
      },
      { replace: true },
    );
  }, [main, searchParams, setSearchParams]);

  // Once that message is on screen: stop following the bottom, bring it to the middle, and
  // light it up for a moment.
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!jump || !loaded) return;
    const index = messages.findIndex((m) => m.id === jump);
    if (index < 0) return setJump(null);
    if (index < start || win === null) {
      stick.current = false;
      setAtBottom(false);
      setWin(startIncluding(index, win === null ? firstStart(messages.length) : start));
      return;
    }
    const target = scrollRef.current?.querySelector(`[data-message-id="${CSS.escape(jump)}"]`);
    if (target) {
      unstick();
      requestAnimationFrame(() => target.scrollIntoView({ block: "center", behavior: "smooth" }));
      setFlash(jump);
    }
    setJump(null);
  }, [jump, loaded, messages, start, win, unstick]);
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 2200);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // ── Commands ──────────────────────────────────────────────────────────────────────────
  const [doneOpen, setDoneOpen] = useState(false);
  const [lastIssue, setLastIssue] = useState<TrackerIssue | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState<string | null>(null);
  // Bumping this asks the box's model list to open (that's what /نموذج does).
  const [openModelMenu, setOpenModelMenu] = useState(0);
  const [summarizing, setSummarizing] = useState(false);

  // Slash commands that installed skills bring along.
  const skillCommands = useMemo<CommandDef[]>(
    () =>
      (skills ?? []).flatMap((s) =>
        s.commands.map((c) => ({
          id: `skill:${s.name}:${c.name}` as const,
          label: `/${c.name}`,
          hint: c.description || t("أمر من مهارة {0}", { 0: s.name }),
          aliases: [c.name],
          Icon: SparkIcon,
          kind: "send" as const,
          from: s.name,
          text: `${c.prompt}\n\n${t("(هالأمر من مهارة «{0}» — اقرأها بأداة skill_read إذا احتجت تفاصيلها.)", { 0: s.name })}`,
        })),
      ),
    [skills],
  );

  const send = (text: string) => {
    follow();
    void session.send(text);
  };
  const lastReplyText = () => messages.findLast((m) => m.role === "assistant")?.content ?? "";

  async function saveSettings(settings: ReplySettings) {
    if (!chatId) return;
    const updated = await updateChatSettings(chatId, settings);
    patchChat(chatId, { settings: updated.settings });
    done(t("انحفظت إعدادات الرد"));
  }
  const quickSetting = (patch: Partial<ReplySettings>) =>
    void saveSettings({ ...(chat?.settings ?? DEFAULT_REPLY_SETTINGS), ...patch }).catch((e: unknown) => complain(t("ما انحفظت إعدادات الرد"), e));

  /** Folds the old turns into a summary so the next messages cost far fewer tokens. */
  async function summarizeNow() {
    if (!chatId || !modelId || summarizing) return;
    setSummarizing(true);
    try {
      const result = await summarizeChat(chatId, modelId);
      patchChat(chatId, { summary: result.summary, summary_until: result.summary_until });
      const saved = Math.max(0, result.approx_tokens_before - result.approx_tokens_after);
      done(t("انطوت {0} رسالة بملخص — توفير ~{1} توكن بكل رسالة جاية (تقريبي)", { 0: result.folded_messages, 1: saved }));
    } catch (e) {
      complain(t("ما قدرت ألخّص"), e);
    } finally {
      setSummarizing(false);
    }
  }

  /** Copies the chat, up to a message or whole, into a new one and opens it. */
  async function fork(message?: ChatMessage) {
    if (!chatId) return;
    try {
      const copy = await forkChat(chatId, message && isStored(message) ? message.id : undefined);
      rememberChat(copy, true);
      void navigate(`/chat/${copy.id}`);
    } catch (e) {
      complain(t("ما قدرت أفرّع المحادثة"), e);
    }
  }

  async function exportChat(format: "md" | "html" = "md") {
    const title = chat?.title ?? t("محادثة");
    const base = title.replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "rafiq-chat";
    try {
      const contents = format === "html" && chatId ? await exportChatFile(chatId, "html") : chatToMarkdown(title, messages);
      const path = await saveTextFile(`${base}.${format}`, contents, format);
      if (path) done(format === "html" ? t("جاهزة للمشاركة: {0}", { 0: path }) : t("انحفظت المحادثة: {0}", { 0: path }));
    } catch (e) {
      complain(t("ما قدرت أصدّر المحادثة"), e);
    }
  }

  /** `/قالب`: the last thing the user asked, saved as a task template. */
  async function keepAsTemplate() {
    const last = messages.findLast((m) => m.role === "user" && m.content.trim());
    if (!last) return complain(t("ما في طلب لأحفظه."));
    try {
      await saveTemplate({ name: last.content.trim().split("\n")[0].slice(0, 48), prompt: last.content, working_dir: folder });
      done(t("انحفظ كقالب — بتلاقيه بصفحة المهام › القوالب"));
    } catch (e) {
      complain(t("ما قدرت أحفظ القالب"), e);
    }
  }

  async function copyLastReply() {
    const text = lastReplyText();
    if (!text) return complain(t("ما في رد لأنسخه."));
    try {
      await navigator.clipboard.writeText(text);
      done(t("انتسخ آخر رد"));
    } catch {
      complain(t("المتصفح منع النسخ — حدد النص وانسخه يدوياً."));
    }
  }

  async function runCommand(cmd: CommandDef) {
    const id = cmd.id;
    if (onHostCommand?.(id)) return;
    // Commands that are really a message (built-in ones and every skill command).
    if (cmd.kind === "send" && cmd.text) {
      if (cmd.needs === "chat" && !chatId) return complain(t("ابدأ المحادثة أول."));
      if (cmd.needs === "folder" && !folder) return complain(t("حدد مجلد للمحادثة أول."));
      return send(cmd.text);
    }
    if (id === "new") return void navigate("/chat");
    if (id === "done") return setDoneOpen(true);
    if (id === "config") return chatId ? setConfigOpen(true) : complain(t("ابدأ المحادثة أول."));
    if (id === "help") return setHelpOpen(true);
    if (id === "model") return setOpenModelMenu((n) => n + 1);
    if (id === "summarize") return summarizeNow();
    if (id === "retry") return void session.retry();
    if (id === "copy") return copyLastReply();
    if (id === "export") return chatId ? setExportOpen(true) : complain(t("ابدأ المحادثة أول."));
    if (id === "share") return chatId ? exportChat("html") : complain(t("ابدأ المحادثة أول."));
    if (id === "memory") return void navigate("/settings?tab=memory");
    if (id === "tasks") return void navigate("/tasks");
    if (id === "schedule") return void navigate("/tasks?view=schedules");
    if (id === "design") return void navigate("/designs");
    if (id === "stop") return void session.stop();
    if (id === "fork") return fork();
    if (id === "pin") return chat ? void pinChat(chat.id, !chat.pinned) : undefined;
    if (id === "title") return chatId ? setRenameOpen(true) : undefined;
    if (id === "template") return keepAsTemplate();
    if (id === "prompts") return setPromptsOpen({ id: null });
    if (id === "folder") {
      const path = await pickFolder(folder ?? undefined);
      if (path) await changeFolder(path).catch((e: unknown) => complain(t("ما قدرت أحدد المجلد"), e));
      else if (!(await canPickNatively())) complain(t("افتح زر المجلد فوق وحط المسار يدوياً."));
    }
  }

  // "Ask the strong model instead", from the note on a reply the smart route answered.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const all = session.get().messages;
      if (id === all.findLast((m) => m.role === "assistant")?.id) void session.retry(true);
      else if (all.some((m) => m.id === id)) notify({ type: "info", title: t("هاد بيشتغل على آخر رد بس.") });
    };
    window.addEventListener(ASK_STRONG_EVENT, onAsk);
    return () => window.removeEventListener(ASK_STRONG_EVENT, onAsk);
  }, [session]);

  // Escape stops the reply from anywhere on the page, unless something open wants it first.
  // With several chats on screen it's the one in use.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!streaming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]')) return;
      const at = document.activeElement;
      const mine = root.current?.contains(at);
      if (mine || (!onClosePane && !at?.closest("[data-chat-view]"))) void session.stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [streaming, session, onClosePane]);

  const resolvePermission = useCallback(
    async (requestId: string, answer: PermissionAnswer, tool?: string) => {
      const taken = await session.resolve(requestId, answer);
      if (taken && answer === "always" && tool) notify({ type: "success", title: t("«{0}» صارت بدون سؤال", { 0: permissionLabelOf(tool) }), description: t("فيك ترجّعها من الإعدادات ← السماحيات") });
      return taken;
    },
    [session],
  );

  // The rows get one unchanging set of actions that always calls the latest handlers.
  const handlers = useRef({ fork, navigate, send });
  useLayoutEffect(() => {
    handlers.current = { fork, navigate, send };
  });
  const rowActions = useMemo<RowActions>(
    () => ({
      openTask: (id) => void handlers.current.navigate(`/tasks/${id}`),
      edit: (m) => {
        session.edit(m);
        setFocus((n) => n + 1);
      },
      fork: (m) => void handlers.current.fork(m),
      savePrompt: (m) => setSavingPrompt(m.content),
      bookmark: (m, on) => void session.bookmark(m, on),
      retry: () => void session.retry(),
      proceed: () => handlers.current.send(t("كمّل")),
      replyFooter: (m) => host.current.replyFooter?.(m) ?? null,
    }),
    [session],
  );

  // ── Drawing ───────────────────────────────────────────────────────────────────────────
  const empty = loaded && messages.length === 0 && !live && mode === "chat" && !handoff;
  // Past this point the history is the bulk of every request — offer the fold once.
  const [quietLong, setQuietLong] = useState(() => Boolean(chatId && hushed().includes(chatId)));
  const longChat = Boolean(chatId) && messages.length >= 20 && !chat?.summary && !streaming && !quietLong;
  // How full the model's window is: the last reply that said so.
  const context = useMemo(() => {
    const usage = messages.findLast((m) => m.usage?.context_tokens && m.usage.context_window)?.usage;
    return usage ? { used: usage.context_tokens!, window: usage.context_window! } : null;
  }, [messages]);
  const title = chat?.title ?? t("محادثة جديدة");
  const rtl = document.documentElement.dir === "rtl";

  return (
    // In a design or motion session the model's thinking stays folded until asked for.
    <FoldThoughts.Provider value={mode !== "chat"}>
      {!onClosePane && (
        <PageMenu
          build={() => [
            { id: "new-chat", label: t("محادثة جديدة"), onSelect: () => void navigate("/chat") },
            { id: "config", label: t("إعدادات الرد"), onSelect: () => setConfigOpen(true), disabled: !chatId },
            { id: "summarize", label: t("لخّص المحادثة"), onSelect: () => void summarizeNow(), disabled: !chatId || summarizing },
            { id: "export", label: t("صدّر المحادثة"), onSelect: () => setExportOpen(true), disabled: !chatId },
            { id: "share", label: t("شارك كصفحة HTML"), onSelect: () => void exportChat("html"), disabled: !chatId },
            { id: "help", label: t("الأوامر والاختصارات"), onSelect: () => setHelpOpen(true) },
          ]}
        />
      )}
      <DropZone onFiles={uploads.add} className={`flex h-full flex-1 flex-col ${shared ? "min-w-[300px]" : "min-w-0"}`}>
        <div ref={root} data-chat-view className="@container relative flex min-h-0 flex-1 flex-col">
          {onClosePane && (
            <header className="flex items-center gap-1 border-b px-3 py-1.5" style={{ borderColor: "var(--color-border)" }}>
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold" dir="auto">
                <TokenText text={title} />
              </span>
              {chatId && (
                <PaneButton label={t("خليها المحادثة الأساسية")} onClick={() => void navigate(`/chat/${chatId}`)}>
                  <MaximizeIcon className="h-3.5 w-3.5" />
                </PaneButton>
              )}
              <PaneButton label={t("سكّر هالمحادثة من الشاشة")} onClick={onClosePane}>
                <XIcon className="h-3.5 w-3.5" />
              </PaneButton>
            </header>
          )}
          {main && (
            <header className="flex items-center justify-between gap-3 px-6 pb-1 pt-3 @max-md:gap-1.5 @max-md:px-3">
              <button
                onClick={onOpenList}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-[var(--color-surface-2)] ${listHidden ? "" : "lg:hidden"}`}
                style={{ color: "var(--color-ink-muted)" }}
                aria-label={t("كل المحادثات")}
                title={t("كل المحادثات")}
              >
                <ChatIcon className="h-4 w-4" />
                <span className="@max-lg:hidden">{t("المحادثات")}</span>
              </button>
              <AnimatePresence mode="wait" initial={false}>
                <motion.h2
                  key={title}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: easeOutExpo }}
                  className="min-w-0 flex-1 truncate text-[17px] font-bold"
                  title={title}
                  dir="auto"
                >
                  <TokenText text={title} />
                </motion.h2>
              </AnimatePresence>
              <AnimatePresence>
                {landed && (
                  <motion.span
                    key={landed}
                    initial={{ opacity: 0, x: rtl ? 14 : -14, scale: 0.9 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: rtl ? -18 : 18, scale: 0.5, transition: { duration: 0.28, ease: "easeIn" } }}
                    transition={{ type: "spring", visualDuration: 0.35, bounce: 0.2 }}
                    className="flex max-w-40 shrink-0 items-center gap-1 rounded-[9px] px-2 py-1 text-[11px]"
                    style={{ background: "var(--color-surface)", color: "var(--color-ink)" }}
                    aria-hidden
                  >
                    <FileIcon className="h-3 w-3 shrink-0" style={{ color: "var(--color-accent)" }} />
                    <span className="truncate" dir="ltr">{landed}</span>
                  </motion.span>
                )}
              </AnimatePresence>
              {activityCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    panelClosedByUser.current = panelOpen;
                    setPanelOpen((v) => !v);
                  }}
                  aria-pressed={panelOpen}
                  title={t("الملفات والأوامر اللي عملها الموديل")}
                  className="flex shrink-0 items-center gap-1.5 rounded-[9px] px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
                  style={{ color: panelOpen ? "var(--color-ink)" : "var(--color-ink-muted)", background: panelOpen ? "var(--color-surface)" : undefined }}
                >
                  <TerminalIcon className="h-4 w-4" />
                  <span className="@max-lg:sr-only">{t("شغله")}</span>
                  <Bump value={activityCount}>
                    <NumberFlow value={activityCount} />
                  </Bump>
                </button>
              )}
              <BookmarksMenu messages={messages} onJump={setJump} onRemove={(m) => void session.bookmark(m, false)} />
              <FolderChip value={folder} onChange={changeFolder} />
              {headerEnd}
            </header>
          )}

          <div className="relative flex min-h-0 flex-1 flex-col">
            {/* A scrolling area has to take focus for the arrow keys to scroll it (WCAG 2.1.1). */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
            <div
              ref={scrollRef}
              onScroll={(e) => onChatScroll(e.currentTarget)}
              onWheel={(e) => e.deltaY < 0 && unstick()}
              onKeyDown={(e) => ["ArrowUp", "PageUp", "Home"].includes(e.key) && unstick()}
              role="region"
              aria-label={t("المحادثة")}
              tabIndex={0}
              className="min-h-0 flex-1 overflow-y-auto focus-visible:outline-offset-[-2px]"
              style={{ overflowAnchor: "none" }}
            >
              <div ref={contentRef} className="mx-auto flex w-full flex-col gap-6 px-6 py-8 @max-md:px-4" style={{ maxWidth: reading }}>
                {empty ? (
                  <Welcome hasModels={usable.length > 0 || !models} onPick={send} onModels={() => void navigate("/models")} />
                ) : !loaded && !error ? (
                  <div className="flex flex-col gap-4">
                    <Skeleton className="h-12 w-2/3 self-end rounded-2xl" />
                    <Skeleton className="h-24 rounded-2xl" />
                  </div>
                ) : (
                  <>
                    {start > 0 && win !== null && (
                      <button
                        onClick={showEarlier}
                        className="self-center rounded-[9px] px-3 py-1 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
                        style={{ color: "var(--color-ink-muted)" }}
                      >
                        {t("{0} رسالة أقدم", { 0: start })}
                      </button>
                    )}
                    {messages.slice(start).map((m, offset) => {
                      const i = start + offset;
                      return (
                        <TranscriptRow
                          key={session.rowKeys.get(m.id) ?? m.id}
                          message={m}
                          model={m.model_id ? byId.get(m.model_id) : undefined}
                          newDay={startsNewDay(messages[i - 1], m)}
                          flash={flash === m.id}
                          summary={chat?.summary_until === m.id ? chat.summary : null}
                          editable={!streaming}
                          bookmarkable={Boolean(chatId) && isStored(m)}
                          last={i === messages.length - 1}
                          actions={rowActions}
                        />
                      );
                    })}
                    {summarizing && (
                      <motion.p
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="flex items-center justify-center gap-2 text-xs"
                        style={{ color: "var(--color-ink-muted)" }}
                      >
                        <CompressIcon className="h-4 w-4" />
                        {t("جارِ تلخيص المحادثة…")}
                      </motion.p>
                    )}
                    {live && <LiveReply session={session} model={byId.get(writer ?? modelId)} onOpenTask={rowActions.openTask} />}
                  </>
                )}

                <AnimatePresence>
                  {chat?.archived_at && (
                    <motion.div
                      key="archived"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
                      style={{ background: "var(--color-surface)", color: "var(--color-ink-muted)" }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ArchiveIcon className="h-4 w-4 shrink-0" />
                        {t("هالمحادثة بالأرشيف — إذا كتبت فيها بترجع لقائمة المحادثات.")}
                      </span>
                      <button
                        onClick={() => void archiveChat(chat.id, false)}
                        className="shrink-0 rounded-[10px] px-2.5 py-1.5 font-medium transition-colors hover:bg-[var(--color-surface-2)]"
                        style={{ color: "var(--color-ink)" }}
                      >
                        {t("رجّعها للقائمة")}
                      </button>
                    </motion.div>
                  )}
                  {error && <ErrorCard key="error" error={error} session={session} />}
                </AnimatePresence>
              </div>
            </div>

            {/* Scrolled up mid-conversation (or a reply is streaming out of view). */}
            <AnimatePresence>
              {!atBottom && messages.length > 0 && (
                <motion.button
                  initial={{ opacity: 0, y: 8, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  transition={snappy}
                  onClick={follow}
                  className="absolute bottom-4 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-[11px] border shadow-lg"
                  style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-ink)" }}
                  aria-label={t("انزل لآخر المحادثة")}
                  title={t("انزل لآخر المحادثة")}
                >
                  <ArrowDownIcon className="h-4 w-4" />
                </motion.button>
              )}
            </AnimatePresence>
          </div>

          <AnimatePresence>
            {longChat && (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="px-[min(1.5rem,4%)]">
                <div className="mx-auto flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2" style={{ maxWidth: reading, background: "var(--color-surface)" }}>
                  <span className="flex min-w-0 items-center gap-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                    <CompressIcon className="h-3.5 w-3.5 shrink-0" />
                    {t("المحادثة صارت طويلة — كل رسالة عم تبعت التاريخ كله للنموذج.")}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => void summarizeNow()}
                      disabled={summarizing}
                      className="tap tap-text tap-go"
                    >
                      {summarizing ? t("جارِ التلخيص…") : t("لخّصها")}
                    </button>
                    <PaneButton
                      label={t("إخفاء")}
                      onClick={() => {
                        setQuietLong(true);
                        if (chatId) hush(chatId);
                      }}
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </PaneButton>
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>{voice && <VoiceConversation key="voice" session={session} onClose={() => setVoice(false)} />}</AnimatePresence>
          <WorkOrb on={live} owner={session.uid} live={session.live} root={root} scroll={scrollRef} />
          <Composer
            ask={live && <AskDock session={session} folder={folder} onResolve={resolvePermission} />}
            box={session.key}
            owner={session.uid}
            uploads={uploads}
            streaming={streaming}
            ready={loaded && Boolean(modelId)}
            noModels={models ? usable.length === 0 : false}
            modelsFailed={!models && Boolean(modelsError)}
            onRetryModels={() => void reloadModels()}
            focus={focus}
            queue={queue}
            onUnqueue={(id, edit) => {
              session.unqueue(id, edit);
              if (edit) setFocus((n) => n + 1);
            }}
            onSendQueue={streaming ? undefined : session.sendQueued}
            editing={Boolean(editing)}
            onCancelEdit={session.cancelEdit}
            voice={voice}
            onVoice={() => setVoice((on) => !on)}
            onSend={(text) => {
              follow();
              session.submit(text, uploads.ready);
            }}
            onStop={() => void session.stop()}
            models={usable}
            modelId={modelId}
            onModel={pickModel}
            folder={folder}
            hasIntegrations={(integrations ?? []).some((i) => i.verify_ok !== false)}
            inChat={Boolean(chatId)}
            openModelMenu={openModelMenu}
            onCommand={(cmd) => void runCommand(cmd)}
            extraCommands={skillCommands}
            mode={mode}
            onIssueMentioned={setLastIssue}
            context={context}
            onSummarize={chatId && messages.length > 2 ? () => void summarizeNow() : undefined}
            summarizing={summarizing}
            effort={chatId ? (chat?.settings?.reasoning_effort ?? null) : newEffort}
            onEffort={(effort) => {
              if (chatId) return quickSetting({ reasoning_effort: effort });
              setNewEffort(effort);
              rememberEffort(effort);
            }}
            webSearch={chat?.settings?.web_search ?? undefined}
            onWebSearch={chatId ? (on) => quickSetting({ web_search: on }) : undefined}
          />
        </div>
      </DropZone>

      {main && panelOpen && (
        <>
          <Resizer
            side="end"
            value={layout.activity}
            min={ACTIVITY_MIN}
            max={ACTIVITY_MAX}
            onChange={(width) => setLayout({ activity: width })}
            onDoubleClick={() => setLayout({ activity: DEFAULT_LAYOUT.activity })}
            label={t("عرض لوحة الشغل")}
          />
          <motion.div
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.28, ease: easeOutExpo }}
            className="flex h-full shrink-0 py-2 pe-2"
            style={{ width: layout.activity }}
          >
            <ActivityPanel
              activity={activity}
              folder={folder}
              tab={panelTab}
              onTab={setPanelTab}
              onClose={() => {
                panelClosedByUser.current = true;
                setPanelOpen(false);
              }}
            />
          </motion.div>
        </>
      )}

      <AnimatePresence>
        {doneOpen && (
          <DoneDialog key="done" preset={lastIssue} defaultComment={lastReplyText().slice(0, 1500)} onClose={() => setDoneOpen(false)} onDone={done} />
        )}
        {configOpen && <ReplyConfigDialog key="config" settings={chat?.settings ?? DEFAULT_REPLY_SETTINGS} onClose={() => setConfigOpen(false)} onSave={saveSettings} />}
        {helpOpen && <HelpDialog key="help" onClose={() => setHelpOpen(false)} extra={skillCommands} mode={mode} />}
        {exportOpen && (
          <ExportDialog
            key="export"
            onClose={() => setExportOpen(false)}
            onPick={(format) => {
              setExportOpen(false);
              void exportChat(format);
            }}
          />
        )}
        {promptsOpen && (
          <PromptLibraryDialog
            key="prompts"
            initialId={promptsOpen.id}
            onClose={() => setPromptsOpen(null)}
            onInsert={(text) => {
              setPromptsOpen(null);
              addUnsent(session.key, text);
              setFocus((n) => n + 1);
            }}
          />
        )}
        {savingPrompt !== null && <SavePromptDialog key="save-prompt" initial={savingPrompt} onClose={() => setSavingPrompt(null)} onSaved={() => setSavingPrompt(null)} />}
        {renameOpen && chatId && (
          <RenameDialog
            key="rename"
            value={chat?.title ?? ""}
            onClose={() => setRenameOpen(false)}
            onSave={(next) => {
              setRenameOpen(false);
              void renameChatTo(chatId, next);
            }}
          />
        )}
      </AnimatePresence>
    </FoldThoughts.Provider>
  );
}

/** The right-click entries that belong to the page. Only the main chat puts them there. */
function PageMenu({ build }: { build: () => MenuEntry[] }) {
  usePageMenu(build);
  return null;
}

function PaneButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-lg p-1.5 transition-colors hover:bg-[var(--color-surface-2)]"
      style={{ color: "var(--color-ink-muted)" }}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

/** What went wrong, in the user's words; the provider's own behind a button. */
function ErrorCard({ error, session }: { error: ChatError; session: ChatSession }) {
  const [open, setOpen] = useState(false);
  const act = "rounded-[9px] px-3 py-1 text-xs font-medium transition-colors hover:bg-[var(--color-surface-2)]";
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="flex flex-col gap-2.5 rounded-2xl border px-4 py-3 text-sm"
      style={{ borderColor: "var(--color-danger)" }}
      role="alert"
    >
      <div className="flex items-start gap-2" style={{ color: "var(--color-danger)" }}>
        <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words" dir="auto">
          {error.text}
        </span>
        <PaneButton label={t("إخفاء")} onClick={() => session.put({ error: null })}>
          <XIcon className="h-3.5 w-3.5" />
        </PaneButton>
      </div>
      {open && error.detail && (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl p-3 text-xs" style={{ background: "var(--color-surface)", color: "var(--color-ink-muted)" }} dir="ltr">
          {error.detail}
        </pre>
      )}
      {(error.retry || error.detail) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {error.retry && (
            <button
              type="button"
              onClick={() => {
                if (error.retry === "reply") return void session.retry();
                session.put({ error: null });
                void session.refresh();
              }}
              className="tap tap-text tap-go"
            >
              <RefreshIcon className="h-3 w-3" />
              {t("جرّب كمان مرة")}
            </button>
          )}
          {error.detail && (
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={act} style={{ color: "var(--color-ink-muted)" }}>
              {open ? t("إخفاء التفاصيل") : t("التفاصيل")}
            </button>
          )}
        </div>
      )}
    </motion.div>
  );
}
