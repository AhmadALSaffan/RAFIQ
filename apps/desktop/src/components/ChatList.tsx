import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "./ui";
import { AnimatePresence, motion } from "motion/react";
import type { ChatSearchResult, ChatSummary, LlmModel } from "../lib/types";
import { searchChats } from "../lib/api";
import { easeOutExpo, snappy } from "../lib/motion";
import { parseUtc, timeAgo } from "../lib/time";
import { folderName } from "../lib/folders";
import { fieldDir } from "../lib/bidi";
import { BrandMark } from "./BrandMark";
import { TokenText } from "./TokenText";
import { ArchiveIcon, CompressIcon, FolderIcon, PencilIcon, PinIcon, PlusIcon, SearchIcon, TrashIcon, XIcon } from "./Icons";
import { useElementMenu } from "./ContextMenu";

import { t } from "../i18n";
import { Skeleton } from "./easy/skeleton";
/** Buckets conversations the way the user thinks about them: pinned first, then by the
 *  calendar ("today" starts at midnight, not 24 hours ago). */
export function bucketOf(chat: Pick<ChatSummary, "pinned" | "updated_at">, now: Date = new Date()): string {
  if (chat.pinned) return t("مثبّتة");
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(parseUtc(chat.updated_at))) / 86_400_000);
  if (days <= 0) return t("اليوم");
  if (days === 1) return t("أمس");
  if (days < 7) return t("آخر ٧ أيام");
  if (days < 30) return t("آخر ٣٠ يوم");
  return t("أقدم");
}

const ORDER = [t("مثبّتة"), t("اليوم"), t("أمس"), t("آخر ٧ أيام"), t("آخر ٣٠ يوم"), t("أقدم")];

// From two characters on, the search looks inside every message (on the agent); one
// character only narrows the titles already on screen.
const DEEP_SEARCH_FROM = 2;
const DEBOUNCE_MS = 220;
/** Rows drawn at first, and added each time the end comes near: hundreds of chats don't cost
 *  more than the ones on screen. */
const BATCH = 40;
const NO_MODELS: LlmModel[] = [];

/** What a row can do; one object for the whole list, so a row is only drawn again for itself. */
interface RowActs {
  open: (id: string) => void;
  startRename: (id: string) => void;
  rename: (chat: ChatSummary, title: string) => void;
  pin: (id: string, pinned: boolean) => void;
  archive: (id: string, archived: boolean) => void;
  remove: (id: string) => void;
}

/** Looks inside the messages as the user types; the newest query wins, older ones are dropped. */
function useChatSearch(query: string, workspaceId?: string | null, refreshKey?: unknown) {
  const [results, setResults] = useState<ChatSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const q = query.trim();
  const deep = q.length >= DEEP_SEARCH_FROM;

  useEffect(() => {
    if (!deep) {
      setResults(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchChats(q, workspaceId, controller.signal)
        .then((found) => setResults(found))
        .catch((e: unknown) => {
          if ((e as { name?: string })?.name !== "AbortError") setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [q, deep, workspaceId, refreshKey]);

  return { deep, results, searching };
}

/** The snippet with the matched words marked. */
function Marked({ text, marks }: { text: string; marks: [number, number][] }) {
  const pieces: React.ReactNode[] = [];
  let at = 0;
  marks.forEach(([start, end], i) => {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(
      <mark
        key={i}
        className="rounded-[3px] px-px"
        style={{ background: "color-mix(in oklch, var(--color-accent) 32%, transparent)", color: "var(--color-ink)" }}
      >
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  });
  if (at < text.length) pieces.push(text.slice(at));
  return <>{pieces}</>;
}

/** Drawn only when the list itself changes: words arriving in a chat don't touch it. */
export const ChatList = memo(function ChatList({
  chats,
  models = NO_MODELS,
  activeId,
  loading = false,
  onNew,
  onOpen,
  onDelete,
  onRename,
  onPin,
  onArchive,
  className = "",
  width,
  workspaceId,
}: {
  chats: ChatSummary[];
  models?: LlmModel[];
  activeId?: string;
  loading?: boolean;
  onNew: () => void;
  /** `messageId` when opened from a search result: the chat opens at that message. */
  onOpen: (id: string, messageId?: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  /** `archived` true moves the chat to the archive, false brings it back. */
  onArchive: (id: string, archived: boolean) => void;
  className?: string;
  width?: number;
  /** Search the same chats the list shows. */
  workspaceId?: string | null;
}) {
  const [query, setQuery] = useState("");
  // A new or deleted chat changes what a search should find, so it searches again.
  const { deep, results, searching } = useChatSearch(query, workspaceId, chats.length);
  const [renaming, setRenaming] = useState<string | null>(null);
  // The archive is its own view of the same list: out of the way, one click to reach.
  const [view, setView] = useState<"chats" | "archive">("chats");
  const active = useMemo(() => chats.filter((c) => !c.archived_at), [chats]);
  const archived = useMemo(
    () => chats.filter((c) => c.archived_at).sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? "")),
    [chats],
  );
  useEffect(() => {
    if (view === "archive" && archived.length === 0) setView("chats");
  }, [view, archived.length]);

  const now = useMinute();
  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? active.filter((c) => c.title.toLowerCase().includes(q)) : active;
  }, [active, query]);
  const shownIn = view === "archive" ? archived : matched;

  // More rows join as the end of the list comes near.
  const [limit, setLimit] = useState(BATCH);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const more = shownIn.length > limit;
  useEffect(() => {
    if (!more || !end.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && setLimit((n) => n + BATCH), { root: scroller.current, rootMargin: "600px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [more, limit]);

  const groups = useMemo(() => {
    const today = new Date(now);
    const map = new Map<string, { count: number; items: ChatSummary[] }>();
    matched.forEach((chat, i) => {
      const name = bucketOf(chat, today);
      const group = map.get(name) ?? { count: 0, items: [] };
      group.count += 1;
      if (i < limit) group.items.push(chat);
      map.set(name, group);
    });
    return ORDER.filter((name) => map.get(name)?.items.length).map((name) => ({ name, ...map.get(name)! }));
  }, [matched, now, limit]);

  const modelOf = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const latest = useRef({ onOpen, onRename, onPin, onArchive, onDelete });
  useLayoutEffect(() => {
    latest.current = { onOpen, onRename, onPin, onArchive, onDelete };
  });
  const acts = useMemo<RowActs>(
    () => ({
      open: (id) => latest.current.onOpen(id),
      startRename: setRenaming,
      rename: (chat, title) => {
        setRenaming(null);
        if (title.trim() && title.trim() !== chat.title) latest.current.onRename(chat.id, title.trim());
      },
      pin: (id, pinned) => latest.current.onPin(id, pinned),
      archive: (id, archived) => latest.current.onArchive(id, archived),
      remove: (id) => latest.current.onDelete(id),
    }),
    [],
  );

  const row = (chat: ChatSummary) => (
    <Row key={chat.id} chat={chat} model={chat.model_id ? modelOf.get(chat.model_id) : undefined} active={chat.id === activeId} renaming={renaming === chat.id} acts={acts} now={now} />
  );

  return (
    <aside
      className={`shrink-0 flex-col overflow-hidden rounded-2xl ${className}`}
      style={{ width: width ?? 240, background: "var(--color-surface)", margin: 8, marginInlineEnd: 0 }}
    >
      <div className="flex flex-col gap-2.5 p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[17px] font-extrabold">{t("المحادثات")}</h2>
          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={onNew}
            aria-label={t("محادثة جديدة")}
            title={t("محادثة جديدة")}
            className="flex h-8 w-8 items-center justify-center rounded-[8px] transition-[filter] hover:brightness-110"
            style={{ background: "var(--color-inverse)", color: "var(--color-on-inverse)" }}
          >
            <PlusIcon className="h-4 w-4" />
          </motion.button>
        </div>

        <div
          className="flex items-center gap-2 rounded-[10px] px-2.5 transition-shadow focus-within:shadow-[0_0_0_1.5px_color-mix(in_oklch,var(--color-ink)_30%,transparent)]"
          style={{ background: "var(--color-surface-2)" }}
        >
          <SearchIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder={t("دوّر بالعناوين والرسائل…")}
            aria-label={t("دوّر بالعناوين والرسائل…")}
            className="w-full bg-transparent py-1.5 text-xs outline-none"
            style={{ color: "var(--color-ink)" }}
            dir={fieldDir(query)}
          />
          <AnimatePresence>
            {query && (
              <motion.button
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                onClick={() => setQuery("")}
                aria-label={t("امسح البحث")}
                className="shrink-0 rounded p-0.5"
                style={{ color: "var(--color-ink-muted)" }}
              >
                <XIcon className="h-3 w-3" />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {loading && chats.length === 0 && (
          <div className="flex flex-col gap-2 px-1">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 rounded-[10px]" />
            ))}
          </div>
        )}

        {deep && (
          <SearchResults
            query={query.trim()}
            results={results}
            searching={searching}
            activeId={activeId}
            onOpen={onOpen}
          />
        )}

        {!deep && view === "archive" && (
          <section>
            <h3
              className="sticky top-0 z-10 px-2 py-1.5 text-[11px] backdrop-blur"
              style={{ color: "var(--color-ink-muted)", background: "color-mix(in oklch, var(--color-surface) 88%, transparent)" }}
            >
              {t("الأرشيف")}
              <span className="num ms-1">{archived.length}</span>
            </h3>
            <p className="px-2 pb-2 text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              {t("مخفية عن القائمة بس البحث بيلاقيها. أي رسالة جديدة فيها بترجّعها.")}
            </p>
            <ul>
              <AnimatePresence initial={false}>{archived.slice(0, limit).map(row)}</AnimatePresence>
            </ul>
          </section>
        )}

        {!deep && view === "chats" && groups.map((group) => (
          <section key={group.name}>
            <h3
              className="sticky top-0 z-10 px-2 py-1.5 text-[11px] backdrop-blur"
              style={{ color: "var(--color-ink-muted)", background: "color-mix(in oklch, var(--color-surface) 88%, transparent)" }}
            >
              {group.name}
              <span className="num ms-1">{group.count}</span>
            </h3>
            <ul>
              <AnimatePresence initial={false}>{group.items.map(row)}</AnimatePresence>
            </ul>
          </section>
        ))}

        {!deep && more && <div ref={end} className="h-px" />}

        {!deep && view === "chats" && !loading && active.length === 0 && (
          <div className="px-1 py-2">
            <EmptyState compact scene="chat" title={t("محادثاتك رح تظهر هون.")} text={t("ابدأ وحدة واسأل رفيق أي شي.")} />
          </div>
        )}
        {!deep && view === "chats" && !loading && active.length > 0 && groups.length === 0 && (
          <p className="px-3 py-8 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>
            {t("ما في محادثة بهالاسم.")}
          </p>
        )}
      </div>

      {!deep && archived.length > 0 && (
        <div className="border-t px-2 py-2" style={{ borderColor: "var(--color-border)" }}>
          <button
            onClick={() => setView(view === "archive" ? "chats" : "archive")}
            className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
            style={{ color: view === "archive" ? "var(--color-ink)" : "var(--color-ink-muted)" }}
            aria-pressed={view === "archive"}
          >
            <ArchiveIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 text-start">{view === "archive" ? t("رجوع للمحادثات") : t("الأرشيف")}</span>
            {view === "chats" && <span className="tabular-nums opacity-70">{archived.length}</span>}
          </button>
        </div>
      )}
    </aside>
  );
});

/** Now, moving on once a minute, so "5 minutes ago" doesn't stay at 5. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function SearchResults({
  query,
  results,
  searching,
  activeId,
  onOpen,
}: {
  query: string;
  results: ChatSearchResult[] | null;
  searching: boolean;
  activeId?: string;
  onOpen: (id: string, messageId?: string) => void;
}) {
  const muted = { color: "var(--color-ink-muted)" };
  return (
    <section aria-live="polite">
      <h3
        className="sticky top-0 z-10 flex items-center gap-1.5 px-2 py-1.5 text-[11px] backdrop-blur"
        style={{ ...muted, background: "color-mix(in oklch, var(--color-bg) 85%, transparent)" }}
      >
        {t("نتائج البحث")}
        {results && <span className="tabular-nums opacity-60">{results.length}</span>}
        {searching && (
          <span
            className="loop-fade ms-auto h-1.5 w-1.5 rounded-full"
            style={{ background: "var(--color-accent)" }}
            aria-label={t("عم يدوّر…")}
          />
        )}
      </h3>

      {results === null && searching && (
        <div className="flex flex-col gap-2 px-1 pt-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-[10px]" />
          ))}
        </div>
      )}

      {results && results.length === 0 && !searching && (
        <p className="px-3 py-8 text-center text-xs leading-relaxed" style={muted}>
          {t("ما لقيت شي بـ «{0}».", { 0: query })}
        </p>
      )}

      <ul>
        <AnimatePresence initial={false}>
          {results?.map((r, i) => (
            <motion.li
              key={r.chat_id}
              layout="position"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, delay: Math.min(i, 8) * 0.02, ease: easeOutExpo } }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              <button
                onClick={() => onOpen(r.chat_id, r.snippet?.message_id)}
                className="flex w-full flex-col items-start gap-1 rounded-[10px] px-3 py-2 text-start transition-colors hover:bg-[var(--color-surface-2)]"
                style={r.chat_id === activeId ? { background: "var(--color-surface-2)" } : undefined}
              >
                <span className="flex w-full items-center gap-1.5">
                  {r.pinned && <PinIcon className="h-3 w-3 shrink-0" style={{ color: "var(--color-ink-muted)" }} />}
                  <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
                    <TokenText text={r.title} />
                  </span>
                </span>
                {r.snippet && (
                  <span className="line-clamp-2 text-[12px] leading-relaxed" dir="auto" style={muted}>
                    <span className="font-medium" style={{ color: "var(--color-ink)" }}>
                      {r.snippet.role === "user" ? t("إنت:") : t("رفيق:")}{" "}
                    </span>
                    <Marked text={r.snippet.text} marks={r.snippet.marks} />
                  </span>
                )}
                <span className="flex items-center gap-1.5 text-[11px]" style={muted}>
                  <span>{timeAgo(r.updated_at)}</span>
                  {r.matches > 0 && (
                    <>
                      <span className="opacity-50" aria-hidden="true">·</span>
                      <span className="tabular-nums">{t("{0} نتيجة", { 0: r.matches })}</span>
                    </>
                  )}
                  {r.title_match && (
                    <>
                      <span className="opacity-50" aria-hidden="true">·</span>
                      <span>{t("بالعنوان")}</span>
                    </>
                  )}
                  {r.archived && (
                    <>
                      <span className="opacity-50" aria-hidden="true">·</span>
                      <span className="flex items-center gap-1">
                        <ArchiveIcon className="h-3 w-3" />
                        {t("مؤرشفة")}
                      </span>
                    </>
                  )}
                </span>
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

const Row = memo(function Row({
  chat,
  model,
  active,
  renaming,
  acts,
}: {
  chat: ChatSummary;
  model?: LlmModel;
  active: boolean;
  renaming: boolean;
  acts: RowActs;
  /** Only here to draw the row again when a minute has passed. */
  now: number;
}) {
  // Shown in the archive: "bring back" instead of pin and archive.
  const archivedView = Boolean(chat.archived_at);
  const onOpen = () => acts.open(chat.id);
  const onStartRename = () => acts.startRename(chat.id);
  const onRename = (title: string) => acts.rename(chat, title);
  const onPin = () => acts.pin(chat.id, !chat.pinned);
  const onArchive = () => acts.archive(chat.id, !chat.archived_at);
  const onDelete = () => acts.remove(chat.id);
  const input = useRef<HTMLInputElement>(null);
  const menu = useElementMenu();

  return (
    <motion.li
      onContextMenu={menu(() => [
        { id: "open", label: t("افتح المحادثة"), onSelect: onOpen },
        ...(archivedView
          ? [{ id: "unarchive", label: t("رجّعها من الأرشيف"), onSelect: onArchive }]
          : [
              { id: "pin", label: chat.pinned ? t("إلغاء التثبيت") : t("ثبّت فوق"), onSelect: onPin },
              { id: "archive", label: t("أرشف المحادثة"), onSelect: onArchive },
            ]),
        { id: "rename", label: t("إعادة تسمية"), onSelect: onStartRename },
        { id: "delete", label: t("احذف المحادثة"), onSelect: onDelete, danger: true },
      ])}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.2, ease: easeOutExpo } }}
      exit={{ opacity: 0, height: 0, transition: { duration: 0.18 } }}
      className="group relative"
    >
      {active && (
        <motion.span
          layoutId="chat-active"
          className="absolute inset-0 rounded-[10px]"
          style={{ background: "var(--color-surface-2)" }}
          transition={snappy}
        />
      )}
      {active && (
        <motion.span
          layoutId="chat-active-bar"
          className="absolute inset-y-2.5 start-0 w-[3px] rounded-full"
          style={{ background: "var(--color-ink)" }}
          transition={snappy}
        />
      )}

      {renaming ? (
        <input
          ref={input}
          autoFocus
          defaultValue={chat.title}
          onBlur={(e) => onRename(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") input.current?.blur();
            if (e.key === "Escape") onRename(chat.title);
          }}
          className="relative w-full rounded-[10px] border px-3 py-2 text-sm outline-none"
          style={{ borderColor: "var(--color-ink-muted)", background: "var(--color-surface)", color: "var(--color-ink)" }}
          dir="auto"
        />
      ) : (
        <button
          onClick={onOpen}
          onDoubleClick={onStartRename}
          className="relative flex w-full flex-col items-start gap-0.5 rounded-[10px] px-3 py-2 text-start transition-colors hover:bg-[var(--color-surface-2)]"
        >
          <span className="flex w-full items-center gap-1.5">
            {chat.pinned && <PinIcon className="h-3 w-3 shrink-0" style={{ color: "var(--color-ink-muted)" }} />}
            <span className="min-w-0 flex-1 truncate text-sm" dir="auto" style={{ color: active ? "var(--color-ink)" : undefined }}>
              <TokenText text={chat.title} />
            </span>
            {chat.streaming && (
              <span
                className="loop-fade h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: "var(--color-accent)" }}
                title={t("عم يكتب رد…")}
                aria-label={t("عم يكتب رد…")}
              />
            )}
          </span>
          <span className="flex w-full items-center gap-1.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            {model && <BrandMark provider={model.provider} className="h-3 w-3 shrink-0" />}
            <span className="shrink-0">{timeAgo(chat.updated_at)}</span>
            {chat.message_count > 0 && (
              <>
                <span className="opacity-50" aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">{t("{0} رسالة", { 0: chat.message_count })}</span>
              </>
            )}
            {chat.summary && (
              <span title={t("متلخّصة — الرسائل القديمة انطوت")} className="flex shrink-0">
                <CompressIcon className="h-3 w-3" />
              </span>
            )}
            {chat.working_dir && (
              <span className="flex min-w-0 items-center gap-1" title={chat.working_dir}>
                <FolderIcon className="h-3 w-3 shrink-0" />
                <span className="truncate" dir="ltr">
                  {folderName(chat.working_dir)}
                </span>
              </span>
            )}
          </span>
        </button>
      )}

      {!renaming && (
        <span
          className="absolute end-1.5 top-1.5 flex items-center gap-0.5 rounded-[10px] p-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100"
          style={{ background: "var(--color-surface-2)" }}
        >
          {!archivedView && (
            <Action label={chat.pinned ? t("إلغاء التثبيت") : t("ثبّت")} onClick={onPin} active={chat.pinned}>
              <PinIcon className="h-3.5 w-3.5" />
            </Action>
          )}
          <Action label={t("إعادة تسمية")} onClick={onStartRename}>
            <PencilIcon className="h-3.5 w-3.5" />
          </Action>
          <Action label={archivedView ? t("رجّعها من الأرشيف") : t("أرشف")} onClick={onArchive}>
            <ArchiveIcon className="h-3.5 w-3.5" />
          </Action>
          <Action label={t("حذف")} onClick={onDelete}>
            <TrashIcon className="h-3.5 w-3.5" />
          </Action>
        </span>
      )}
    </motion.li>
  );
});

function Action({
  label,
  onClick,
  children,
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
}) {
  return (
    <motion.button
      whileTap={{ scale: 0.88 }}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className="rounded p-1 transition-colors hover:bg-[var(--color-surface)]"
      style={{
        color: active ? "var(--color-ink)" : "var(--color-ink-muted)",
      }}
    >
      {children}
    </motion.button>
  );
}
