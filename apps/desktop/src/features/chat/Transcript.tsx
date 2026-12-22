/**
 * Everything that renders *inside* the conversation: the welcome screen, day dividers,
 * user bubbles, assistant blocks (text, tool steps, permissions, task cards) and the
 * summary marker. No data fetching lives here — it all arrives as props.
 */

import { CitationScope, KnowledgeSources, type CitationsPart } from "./citations";
import { useNavigate } from "react-router-dom";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { StudioCard } from "./StudioCard";
import { SpeakButton } from "./SpeakButton";
import { CouncilRecord } from "./CouncilRecord";
import { RoutedNote, SourcesList } from "./ReplyExtras";
import { AnimatePresence, animate, motion } from "motion/react";
import { forgetSendOrigin, sendOrigin } from "./sendFlight";
import type { ChatMessage, ChatPart, LlmModel, TaskStatus, TurnUsage } from "../../lib/types";
import { easeOutExpo, listContainer, listItem, snappy } from "../../lib/motion";
import { clockTime, dayLabel, isNewDay } from "../../lib/time";
import { BrandMark } from "../../components/BrandMark";
import { useElementMenu } from "../../components/ContextMenu";
import { Markdown } from "../../components/Markdown";
import { TokenText } from "../../components/TokenText";
import { AttachmentGallery } from "../../components/Attachments";
import { FileCard } from "./FileCard";
import { statusOf } from "./WorkStatus";
import { WorkGroup, type LiveWork } from "./WorkGroup";
import { blocksOf, type TaskRef } from "./work";
import { CopyButton } from "../../components/MotionKit";
import { CompressIcon, ForkIcon, ModelsIcon, RefreshIcon, TasksIcon } from "../../components/Icons";
import { saveAsNote } from "../notes/saveAsNote";
import { Button } from "../../components/ui";
import { Logo } from "../../components/Logo";
import { Illustration } from "../../components/Illustration";
import { LedBar } from "../../components/brand";
import { StatusPill } from "../../components/StatusPill";
import { CARD_TOOLS, SILENT_TOOLS, textOf, type Making } from "./draft";
import { isGone, useTaskSummaries } from "./taskStatus";
import { SUGGESTIONS } from "./constants";
import { StarButton } from "./bookmarks";
import { useLiveDraft } from "./liveDraft";
import type { ChatSession } from "./session";

import { Link } from "react-router-dom";
import { t } from "../../i18n";
import { useSmoothText } from "../../lib/smoothText";
/** First screen of an empty chat: what رفيق can do, in one glance. */
export function Welcome({ hasModels, onPick, onModels }: { hasModels: boolean; onPick: (text: string) => void; onModels: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: easeOutExpo }}
      className="flex flex-col items-center py-10 text-center"
    >
      <motion.div
        initial={{ scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.6, ease: easeOutExpo }}
      >
        <Illustration scene="thinking" size={170} />
      </motion.div>
      <h2 className="mt-5 text-[30px] font-extrabold leading-tight">{t("أهلاً، شو ببالك اليوم؟")}</h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
        {hasModels
          ? t("اسألني أي شي، ابعتلي صور أو ملفات، حدد مجلد من فوق لأعدّل ملفاته، أو ابعت خطة وأنا بحوّلها لمهام.")
          : t("أضف نموذج شغّال أولاً عشان نقدر نحكي.")}
      </p>
      <Link to="/guide" className="mt-2 text-xs underline underline-offset-2" style={{ color: "var(--color-ink-muted)" }}>
        {t("أول مرة؟ شوف كيف بيشتغل رفيق")}
      </Link>

      {hasModels ? (
        <motion.div variants={listContainer} initial="hidden" animate="show" className="mt-7 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
          {SUGGESTIONS.map((s, i) => (
            <motion.button
              key={s.text}
              variants={listItem}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.99 }}
              onClick={() => onPick(s.text)}
              className="flex flex-col gap-2 rounded-2xl p-4 text-start transition-colors hover:bg-[var(--color-surface-2)]"
              style={{ background: "var(--color-surface)" }}
            >
              <span className="num text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="block text-sm font-medium" dir="auto">
                {s.text}
              </span>
              <span className="mt-0.5 block text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {s.hint}
              </span>
            </motion.button>
          ))}
        </motion.div>
      ) : (
        <Button className="mt-6" onClick={onModels}>
          <ModelsIcon className="h-4 w-4" />
          {t("روح للنماذج")}
        </Button>
      )}
    </motion.div>
  );
}

/** What a row can do. One stable object for the whole transcript, so a row only
 *  re-renders when its own message changes — not on every token of a streaming reply. */
export interface RowActions {
  openTask: (id: string) => void;
  edit: (message: ChatMessage) => void;
  fork: (message: ChatMessage) => void;
  savePrompt: (message: ChatMessage) => void;
  bookmark: (message: ChatMessage, bookmarked: boolean) => void;
  /** Ask the last question again. */
  retry: () => void;
  /** Go on from where the reply stopped short. */
  proceed: () => void;
  /** What the host page puts under a reply (the design page: take it back, compare it). */
  replyFooter: (message: ChatMessage) => React.ReactNode;
}

/** One message of a saved conversation, with the day marker above it and the summary
 *  marker below it when they belong there. */
export const TranscriptRow = memo(function TranscriptRow({
  message,
  model,
  newDay,
  flash,
  summary,
  editable,
  bookmarkable,
  last,
  actions,
}: {
  message: ChatMessage;
  model?: LlmModel;
  newDay: boolean;
  /** Lit up for a moment after a jump to it. */
  flash: boolean;
  summary?: string | null;
  /** Off while a reply streams: editing or forking mid-reply would race it. */
  editable: boolean;
  bookmarkable: boolean;
  /** The chat's last message: the one that can be asked again, or gone on from. */
  last: boolean;
  actions: RowActions;
}) {
  return (
    <div className="flex flex-col gap-6">
      {newDay && <DayDivider iso={message.created_at} />}
      {/* Where a search result or a bookmark lands. */}
      <div
        data-message-id={message.id}
        className="flex flex-col rounded-2xl transition-[outline-color] duration-700"
        style={{
          outline: "2px solid",
          outlineOffset: 8,
          outlineColor: flash ? "color-mix(in oklch, var(--color-accent) 60%, transparent)" : "transparent",
        }}
      >
        <MessageView
          message={message}
          model={model}
          onOpenTask={actions.openTask}
          onEdit={editable ? actions.edit : undefined}
          onFork={editable ? actions.fork : undefined}
          onSavePrompt={actions.savePrompt}
          onBookmark={bookmarkable ? actions.bookmark : undefined}
          onRetry={editable && last ? actions.retry : undefined}
          onProceed={editable && last ? actions.proceed : undefined}
        />
      </div>
      {message.role === "assistant" && actions.replyFooter(message)}
      {summary && <SummaryDivider summary={summary} />}
    </div>
  );
});

export function startsNewDay(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  return isNewDay(previous?.created_at, message.created_at);
}

/** Quiet date marker between days of a long-running conversation. */
export function DayDivider({ iso }: { iso: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1" style={{ background: "var(--color-border)" }} />
      <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
        {dayLabel(iso)}
      </span>
      <span className="h-px flex-1" style={{ background: "var(--color-border)" }} />
    </div>
  );
}

export function MessageView({
  message,
  model,
  onOpenTask,
  onEdit,
  onFork,
  onSavePrompt,
  onBookmark,
  onRetry,
  onProceed,
}: {
  message: ChatMessage;
  model?: LlmModel;
  onOpenTask: (id: string) => void;
  /** Rewind to before this question and put it back in the box (off while a reply runs). */
  onEdit?: (message: ChatMessage) => void;
  /** Copy the chat up to here into a new one. */
  onFork?: (message: ChatMessage) => void;
  /** Keep this question as a reusable prompt. */
  onSavePrompt?: (message: ChatMessage) => void;
  /** Star this message (or take the star off). */
  onBookmark?: (message: ChatMessage, bookmarked: boolean) => void;
  onRetry?: () => void;
  onProceed?: () => void;
}) {
  const starred = Boolean(message.bookmarked_at);
  const menu = useElementMenu();
  // Just sent: the words fly from the composer's box to where the bubble lands.
  const bubble = useRef<HTMLDivElement>(null);
  const [from] = useState(() => (message.role === "user" && message.id.startsWith("temp-") ? sendOrigin() : null));
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!from || !el) return;
    forgetSendOrigin();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Measured a frame later: the chat scrolls to the new message after it renders.
    el.style.opacity = "0";
    const frame = requestAnimationFrame(() => {
      const to = el.getBoundingClientRect();
      const rtl = document.documentElement.dir === "rtl";
      el.style.opacity = "";
      void animate(
        el,
        { x: [rtl ? from.left - to.left : from.right - to.right, 0], y: [from.top - to.top, 0], scale: [0.97, 1], opacity: [0.4, 1] },
        { type: "spring", visualDuration: 0.5, bounce: 0.14, opacity: { duration: 0.2 } },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      el.style.opacity = "";
    };
  }, [from]);
  if (message.role === "user") {
    return (
      // Sent: the bubble springs up out of the composer's corner (the end edge), sharpening as it lands.
      <motion.div
        initial={from ? false : { opacity: 0, y: 18, scale: 0.9, filter: "blur(4px)" }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
        transition={{ type: "spring", visualDuration: 0.38, bounce: 0.22, opacity: { duration: 0.18 }, filter: { duration: 0.24 } }}
        style={{ transformOrigin: document.documentElement.dir === "rtl" ? "0% 100%" : "100% 100%" }}
        className="group flex max-w-[85%] flex-col items-end gap-2 self-end"
        onContextMenu={menu(() => [
          { id: "copy", label: t("انسخ الرسالة"), onSelect: () => void navigator.clipboard.writeText(message.content) },
          ...(onEdit ? [{ id: "edit", label: t("عدّل وابعت من جديد"), onSelect: () => onEdit(message) }] : []),
          ...(onFork ? [{ id: "fork", label: t("افرع محادثة من هون"), onSelect: () => onFork(message) }] : []),
          ...(onSavePrompt && message.content ? [{ id: "prompt", label: t("احفظه كبرومبت"), onSelect: () => onSavePrompt(message) }] : []),
          ...(onBookmark ? [{ id: "bookmark", label: starred ? t("شيل العلامة") : t("علّم الرسالة"), onSelect: () => onBookmark(message, !starred) }] : []),
        ])}
      >
        {message.attachments && message.attachments.length > 0 && <AttachmentGallery attachments={message.attachments} align="end" />}
        {message.content && (
          <div ref={bubble} className="max-w-full rounded-2xl px-4 py-3 text-[0.9375rem] leading-relaxed" style={{ background: "var(--color-surface)" }}>
            <LongText text={message.content} />
          </div>
        )}
        <div className="flex items-center gap-1">
          {onBookmark && (
            <StarButton
              on={starred}
              onToggle={() => onBookmark(message, !starred)}
              className={starred ? "" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"}
            />
          )}
          <div className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 has-[[role=status]]:opacity-100">
          {message.content && (
            <CopyButton
              value={message.content}
              label={t("نسخ")}
              copiedLabel={t("انتسخ")}
              className="rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
              style={{ color: "var(--color-ink-muted)" }}
            />
          )}
          {onEdit && message.content && (
            <button
              onClick={() => onEdit(message)}
              title={t("عدّل السؤال وابعته من جديد. اللي بعده بينمسح لما تبعت.")}
              className="rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
              style={{ color: "var(--color-ink-muted)" }}
            >
              {t("عدّل")}
            </button>
          )}
          {onFork && (
            <button
              onClick={() => onFork(message)}
              title={t("انسخ المحادثة لهون بمحادثة جديدة، وخلّي هاي متل ما هي")}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
              style={{ color: "var(--color-ink-muted)" }}
            >
              <ForkIcon className="h-3 w-3" />
              {t("فرّع")}
            </button>
          )}
          {message.created_at && (
            <span className="px-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }} dir="auto">
              {clockTime(message.created_at)}
            </span>
          )}
          </div>
        </div>
      </motion.div>
    );
  }
  const parts: ChatPart[] = message.parts?.length ? message.parts : message.content ? [{ kind: "text", text: message.content }] : [];
  return (
    <AssistantBlock
      parts={parts}
      reasoning={message.reasoning ?? ""}
      model={model}
      onOpenTask={onOpenTask}
      bookmarked={starred}
      onBookmark={onBookmark ? () => onBookmark(message, !starred) : undefined}
      messageId={message.id}
      usage={message.usage}
      onRetry={onRetry}
      onProceed={onProceed}
    />
  );
}

/** Past this a sent message opens folded: a pasted log or file would push the whole chat away. */
const LONG_LINES = 20;
const LONG_CHARS = 1800;

/** The words of a sent message; a very long one shows its start until it's opened. */
function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  let lines = 1;
  for (let i = text.indexOf("\n"); i !== -1 && lines <= LONG_LINES; i = text.indexOf("\n", i + 1)) lines += 1;
  const long = lines > LONG_LINES || text.length > LONG_CHARS;
  const folded = long && !open;
  // Folded, only the start is drawn at all: colouring the mentions of a whole file costs.
  const shown = folded ? text.split("\n", LONG_LINES).join("\n").slice(0, LONG_CHARS) : text;
  return (
    <>
      <div
        className="overflow-hidden whitespace-pre-wrap break-words"
        style={folded ? { maxHeight: "17rem", maskImage: "linear-gradient(to bottom, black 70%, transparent)" } : undefined}
        dir="auto"
      >
        <TokenText text={shown} />
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-1.5 rounded-md text-xs font-medium underline-offset-2 hover:underline"
          style={{ color: "var(--color-ink-muted)" }}
        >
          {open ? t("اعرض أقل") : t("اعرض الرسالة كلها")}
        </button>
      )}
    </>
  );
}

/** What the reply cost, in the quietest form that is still readable. Cached input is
 *  called out because it's the cheap part — it's how you tell the saving is working. */
function UsageLine({ usage }: { usage: TurnUsage }) {
  // A provider that counted nothing: only the time was kept, and it's said above the reply.
  if (usage.prompt_tokens === undefined) return null;
  const input = usage.prompt_tokens.toLocaleString("en");
  const output = (usage.completion_tokens ?? 0).toLocaleString("en");
  const cached = usage.cached_tokens ? t(" · {0} منها مخزّنة", { 0: usage.cached_tokens.toLocaleString("en") }) : "";
  const spent = usage.cost_usd ?? 0;
  const cost = spent >= 0.000001 ? ` · $${spent < 0.01 ? spent.toFixed(4) : spent.toFixed(2)}` : "";
  // How fast it wrote, and how long it took to start — the numbers that tell a slow local
  // model apart from a long prompt.
  const speed = usage.tokens_per_second ? ` · ${t("{0} توكن/ث", { 0: usage.tokens_per_second.toLocaleString("en", { maximumFractionDigits: 1 }) })}` : "";
  const start = usage.first_token_seconds != null && usage.first_token_seconds >= 0.1
    ? ` · ${t("أول كلمة بعد {0} ث", { 0: usage.first_token_seconds.toLocaleString("en", { maximumFractionDigits: 1 }) })}`
    : "";
  return (
    <span className="px-2 text-[11px] tabular-nums opacity-0 transition-opacity group-hover:opacity-100" style={{ color: "var(--color-ink-muted)" }}>
      {t("{0} توكن دخل · {1} خرج", { 0: input, 1: output })}
      {cached}
      {cost}
      {speed}
      {start}
    </span>
  );
}

/** The reply being written. It alone hears every word, so nothing around it is drawn again. */
export function LiveReply({
  session,
  model,
  onOpenTask,
}: {
  session: ChatSession;
  model?: LlmModel;
  onOpenTask: (id: string) => void;
}) {
  const draft = useLiveDraft(session.live);
  if (!draft) return null;
  return (
    <AssistantBlock
      parts={draft.parts}
      reasoning={draft.reasoning}
      live
      model={model}
      onOpenTask={onOpenTask}
      making={draft.making}
      status={{ since: session.live.startedAt, retrying: draft.retrying, offline: draft.offline, thinking: draft.reasoning.slice(draft.thoughtFrom ?? 0) }}
    />
  );
}

export function AssistantBlock({
  parts,
  reasoning,
  live = false,
  model,
  usage,
  making,
  onOpenTask,
  bookmarked = false,
  onBookmark,
  messageId,
  onRetry,
  onProceed,
  status,
}: {
  parts: ChatPart[];
  reasoning: string;
  live?: boolean;
  model?: LlmModel;
  /** What this reply cost, saved with it. */
  usage?: TurnUsage | null;
  /** What a live reply is still writing out. */
  making?: Making[];
  onOpenTask: (id: string) => void;
  /** A saved reply can be starred; the one still streaming can't. */
  bookmarked?: boolean;
  onBookmark?: () => void;
  messageId?: string;
  onRetry?: () => void;
  onProceed?: () => void;
  /** The state of a live reply, for the line over it. */
  status?: Omit<LiveWork, "status">;
}) {
  const menu = useElementMenu();
  // Reading a skill is housekeeping, not something the user asked for — keep it off screen,
  // and let the ordinary "thinking" state cover the wait.
  const visible = parts.filter((p) => !(p.kind === "tool" && (SILENT_TOOLS.has(p.tool) || (CARD_TOOLS.has(p.tool) && p.ok !== false))));
  const text = textOf(visible);
  // The knowledge-base passages this reply may cite; drawn under it, not in the flow.
  const citations = visible.find((p): p is CitationsPart => p.kind === "citations");
  const blocks = blocksOf(
    visible.filter((p) => p.kind !== "citations"),
    making,
  );
  const now = live ? statusOf(visible, making) : null;
  // Only what the line shows goes to it, so it isn't drawn again with every word of the answer.
  const work: LiveWork | undefined = now && status ? { ...status, status: now, thinking: now.kind === "thinking" ? status.thinking : "" } : undefined;
  const lastFile = blocks.findLast((b) => b.kind === "file")?.key;
  const navigate = useNavigate();
  const openNote = (path: string) => navigate(`/notes?${new URLSearchParams({ path })}`);

  return (
    // A new reply unfolds from beside the avatar (its start corner) — the answer to the bubble above.
    <motion.div
      initial={live ? { opacity: 0, y: 8, scale: 0.97, filter: "blur(3px)" } : false}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      transition={{ type: "spring", visualDuration: 0.42, bounce: 0.14, opacity: { duration: 0.2 }, filter: { duration: 0.26 } }}
      style={{ transformOrigin: document.documentElement.dir === "rtl" ? "100% 0%" : "0% 0%" }}
      className="group flex gap-3"
      onContextMenu={menu(() => [
        { id: "copy-reply", label: t("انسخ الرد"), disabled: !text, onSelect: () => void navigator.clipboard.writeText(text) },
        ...(onRetry ? [{ id: "retry", label: t("اسأل من جديد"), onSelect: onRetry }] : []),
        { id: "save-note", label: t("احفظ كملاحظة"), disabled: !text, onSelect: () => void saveAsNote(text, openNote) },
        ...(onBookmark ? [{ id: "bookmark", label: bookmarked ? t("شيل العلامة") : t("علّم الرسالة"), onSelect: onBookmark }] : []),
      ])}
    >
      {/* The model that wrote the reply gets the byline, not the app. */}
      {model ? (
        <span className="reply-mark" title={model.name}>
          <BrandMark provider={model.provider} className="h-4 w-4" />
        </span>
      ) : (
        <Logo className="h-[30px] w-[30px] shrink-0" />
      )}
      <CitationScope part={citations} text={text}>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {blocks.map((block) => {
          if (block.kind === "work")
            return (
              <WorkGroup
                key={block.key}
                steps={block.steps}
                thought={block.first ? reasoning : ""}
                last={block.last}
                live={block.last ? work : undefined}
                seconds={usage?.seconds}
                stopped={usage?.stopped}
              />
            );
          if (block.kind === "file")
            return <FileCard key={block.key} part={block.part} making={block.making} waiting={now?.kind === "permission" && block.part === null} now={live && block.key === lastFile} />;
          if (block.kind === "tasks")
            return block.tasks.length === 1 ? (
              <TaskCard key={block.key} taskId={block.tasks[0].task_id} title={block.tasks[0].title} onOpen={() => onOpenTask(block.tasks[0].task_id)} fresh={live} />
            ) : (
              <TaskGroup key={block.key} tasks={block.tasks} onOpen={onOpenTask} fresh={live} />
            );
          const part = block.part;
          return (
            // The orb runs along the end of the words being written.
            <div key={block.key} className={live ? "appear" : undefined} data-orb={live && block.last && part.kind === "text" ? "words" : undefined}>
              {part.kind === "text" ? (
                <StreamedMarkdown text={part.text} live={live && block.last} />
              ) : part.kind === "studio" ? (
                <StudioCard item={part} fresh={live} />
              ) : part.kind === "council" ? (
                <CouncilRecord seats={part.seats} />
              ) : part.kind === "routed" ? (
                <RoutedNote part={part} messageId={live ? undefined : messageId} />
              ) : part.kind === "notice" ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                  <span>{part.text}</span>
                  {part.action === "continue" && onProceed && (
                    <button type="button" onClick={onProceed} className="tap tap-text tap-go">
                      {t("كمّل")}
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
        {!live && <SourcesList parts={visible} text={text} />}
        {citations && <KnowledgeSources part={citations} text={text} />}
        {!live && (text || onBookmark || onRetry) && (
          <div className="-mt-1 flex flex-wrap items-center gap-0.5 self-start">
          {onBookmark && (
            <StarButton on={bookmarked} onToggle={onBookmark} className={bookmarked ? "" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"} />
          )}
          {text && (
            <CopyButton
              value={text}
              label={t("نسخ الرد")}
              copiedLabel={t("انتسخ")}
              className="rounded-md px-2 py-1 text-xs opacity-0 transition-opacity hover:bg-[var(--color-surface-2)] focus-visible:opacity-100 group-hover:opacity-100 has-[[role=status]]:opacity-100"
              style={{ color: "var(--color-ink-muted)" }}
            />
          )}
          {text && <SpeakButton text={text} className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100" />}
          {text && (
            <button
              onClick={() => void saveAsNote(text, openNote)}
              className="rounded-md px-2 py-1 text-xs opacity-0 transition-opacity hover:bg-[var(--color-surface-2)] focus-visible:opacity-100 group-hover:opacity-100"
              style={{ color: "var(--color-ink-muted)" }}
            >
              {t("احفظ كملاحظة")}
            </button>
          )}
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              title={t("اسأل من جديد. هالرد بينمسح وبيجي بداله واحد جديد.")}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs opacity-0 transition-opacity hover:bg-[var(--color-surface-2)] focus-visible:opacity-100 group-hover:opacity-100"
              style={{ color: "var(--color-ink-muted)" }}
            >
              <RefreshIcon className="h-3 w-3" />
              {t("اسأل من جديد")}
            </button>
          )}
          {usage && <UsageLine usage={usage} />}
          </div>
        )}
      </div>
      </CitationScope>
    </motion.div>
  );
}

/** A task the model created from the chat; tracks its live status until it settles. */
function TaskCard({ taskId, title, onOpen, fresh }: { taskId: string; title: string; onOpen: () => void; fresh: boolean }) {
  const summary = useTaskSummaries([taskId]).get(taskId);
  const gone = isGone(taskId);
  const status: TaskStatus | null = summary?.status ?? null;

  return (
    <motion.button
      onClick={gone ? undefined : onOpen}
      disabled={gone}
      initial={fresh ? { scale: 0.94, opacity: 0 } : false}
      animate={{ scale: 1, opacity: gone ? 0.55 : 1 }}
      whileHover={gone ? undefined : { y: -2 }}
      whileTap={gone ? undefined : { scale: 0.98 }}
      transition={snappy}
      className={`flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-start ${fresh ? "flash-accent" : ""}`}
      style={{ background: "var(--color-surface)" }}
    >
      <span className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
          style={{ background: "var(--color-inverse)", color: "var(--color-on-inverse)" }}
        >
          <TasksIcon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0">
          <span className="block text-[11px]" style={{ color: summary?.needs_approval ? "var(--color-accent)" : "var(--color-ink-muted)" }}>
            {gone ? t("مهمة انحذفت") : summary?.needs_approval ? t("بتستنى موافقتك — افتحها") : t("مهمة من المحادثة")}
          </span>
          <span className="mt-0.5 block truncate text-sm font-medium">
            <TokenText text={title} />
          </span>
        </span>
      </span>
      {status && !gone && <StatusPill status={status} />}
    </motion.button>
  );
}

/** A batch of tasks: how far along it is at a glance, and each task one click away. */
function TaskGroup({ tasks, onOpen, fresh }: { tasks: TaskRef[]; onOpen: (id: string) => void; fresh: boolean }) {
  const known = useTaskSummaries(tasks.map((task) => task.task_id));
  const count = (status: TaskStatus) => tasks.filter((task) => known.get(task.task_id)?.status === status).length;
  const done = count("completed");
  const failed = count("failed") + count("cancelled");
  const running = count("running");
  const waiting = tasks.length - done - failed - running;
  const approvals = tasks.filter((task) => known.get(task.task_id)?.needs_approval).length;
  const settled = done + failed;

  return (
    <motion.div
      initial={fresh ? { scale: 0.97, opacity: 0 } : false}
      animate={{ scale: 1, opacity: 1 }}
      transition={snappy}
      className={`overflow-hidden rounded-2xl ${fresh ? "flash-accent" : ""}`}
      style={{ background: "var(--color-surface)" }}
    >
      <div className="flex items-center gap-3 px-4 pb-2 pt-3.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
          style={{ background: "var(--color-inverse)", color: "var(--color-on-inverse)" }}
        >
          <TasksIcon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">
            {/* Arabic counts: 2–10 take the plural, 11 and up the singular. */}
            {tasks.length <= 10 ? t("{0} مهام", { 0: tasks.length }) : t("{0} من المهام", { 0: tasks.length })}
          </span>
          <span className="flex flex-wrap gap-x-2 text-xs tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
            {running > 0 && <span style={{ color: "var(--color-ink)" }}>{t("{0} شغّالة", { 0: running })}</span>}
            {waiting > 0 && <span>{t("{0} بالانتظار", { 0: waiting })}</span>}
            {done > 0 && <span style={{ color: "var(--color-success)" }}>{t("{0} خلصت", { 0: done })}</span>}
            {failed > 0 && <span style={{ color: "var(--color-danger)" }}>{t("{0} وقفت", { 0: failed })}</span>}
            {approvals > 0 && <span style={{ color: "var(--color-accent)" }}>{t("{0} بتستنى موافقتك", { 0: approvals })}</span>}
          </span>
        </span>
        <span className="num shrink-0 text-lg font-bold" dir="ltr">
          {settled}
          <span style={{ color: "var(--color-ink-muted)" }}>/{tasks.length}</span>
        </span>
      </div>
      <LedBar value={settled / tasks.length} segments={Math.min(Math.max(tasks.length, 8), 24)} label={t("المهام اللي خلصت")} className="mx-4 mb-3" />
      <ul className="max-h-72 overflow-y-auto border-t py-1" style={{ borderColor: "var(--color-border)" }}>
        {tasks.map((task) => {
          const summary = known.get(task.task_id);
          const gone = isGone(task.task_id);
          return (
            <li key={task.task_id}>
              <button
                onClick={gone ? undefined : () => onOpen(task.task_id)}
                disabled={gone}
                className="flex w-full items-center gap-3 px-4 py-1.5 text-start transition-colors hover:bg-[var(--color-surface-2)] disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  <TokenText text={task.title} />
                </span>
                {summary?.needs_approval && (
                  <span className="shrink-0 text-[11px]" style={{ color: "var(--color-accent)" }}>
                    {t("بتستنى موافقتك")}
                  </span>
                )}
                {gone ? (
                  <span className="shrink-0 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    {t("انحذفت")}
                  </span>
                ) : (
                  summary && <StatusPill status={summary.status} />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </motion.div>
  );
}

/** A reply still streaming, revealed word by word at an even pace. */
function StreamedMarkdown({ text, live }: { text: string; live: boolean }) {
  const shown = useSmoothText(text, live);
  return <Markdown text={shown} live={live} />;
}

/** Marks where the older turns were folded into a summary, and shows what was kept. */
export function SummaryDivider({ summary }: { summary: string }) {
  const [open, setOpen] = useState(false);
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: easeOutExpo }}>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1" style={{ background: "var(--color-border)" }} />
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1.5 rounded-[10px] border px-3 py-1 text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
          style={{ borderColor: "var(--color-border)", color: "var(--color-ink-muted)" }}
        >
          <CompressIcon className="h-3.5 w-3.5" />
          {t("اللي فوق انطوى بملخص —")} {open ? t("إخفاء") : t("اعرضه")}
        </button>
        <span className="h-px flex-1" style={{ background: "var(--color-border)" }} />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: easeOutExpo }}
            className="mt-3 overflow-hidden whitespace-pre-wrap rounded-2xl px-4 py-3 text-xs leading-relaxed"
            style={{ background: "var(--color-surface)", color: "var(--color-ink-muted)" }}
          >
            {summary}
          </motion.p>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
