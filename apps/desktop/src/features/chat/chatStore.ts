/**
 * Every chat there is, once, for the whole app: the list beside the conversation, the panes,
 * the tabs along the top and the search palette all read it, so a new title or a reply that
 * finished shows everywhere at the same moment. Changes are shown at once and put back, with
 * the reason, if the agent refuses them.
 */

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { activeChats, deleteChat, listChats, quietly, renameChat, setChatArchived, setChatFolder, setChatPinned } from "../../lib/api";
import { announceDone } from "../../lib/background";
import { cell, useCell } from "../../lib/cached";
import { notify, dismissToast } from "../../lib/toast";
import type { ChatDetail, ChatSummary } from "../../lib/types";
import { t } from "../../i18n";

/** Deleted here, still undoable: the agent hasn't been told yet. */
const leaving = new Map<string, { timer: number; chat: ChatSummary }>();
const UNDO_MS = 8000;

export const chatsCell = cell(async () => (await listChats(undefined, true)).filter((c) => !leaving.has(c.id)));

// Design and motion chats aren't in the list; their page still needs their settings and folder.
let apart = new Map<string, ChatSummary>();
const apartListeners = new Set<() => void>();
const setApart = (next: Map<string, ChatSummary>) => {
  apart = next;
  apartListeners.forEach((l) => l());
};

// The agent writes the same moment as "… 01:38" in one place and "…T01:38" in another.
const when = (c: ChatSummary) => c.updated_at.replace(" ", "T");
const byRecency = (a: ChatSummary, b: ChatSummary) => Number(b.pinned) - Number(a.pinned) || (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0);

export function findChat(id: string | null | undefined): ChatSummary | undefined {
  if (!id) return undefined;
  return chatsCell.get().data?.find((c) => c.id === id) ?? apart.get(id);
}

/** The list, filtered to the workspace on screen. */
export function useChats(workspaceId: string | null): { chats: ChatSummary[]; loading: boolean } {
  const { data, loading } = useCell(chatsCell);
  const chats = useMemo(() => (data ?? []).filter((c) => !workspaceId || c.workspace_id === workspaceId), [data, workspaceId]);
  return { chats, loading };
}

export function useChatSummary(id: string | null | undefined): ChatSummary | undefined {
  const listed = useSyncExternalStore(chatsCell.subscribe, () => findChat(id));
  const own = useSyncExternalStore(
    (l) => {
      apartListeners.add(l);
      return () => apartListeners.delete(l);
    },
    () => (id ? apart.get(id) : undefined),
  );
  return listed ?? own;
}

export function patchChat(id: string, patch: Partial<ChatSummary> | ((chat: ChatSummary) => Partial<ChatSummary>)): void {
  const apply = (c: ChatSummary) => {
    const next = typeof patch === "function" ? patch(c) : patch;
    return (Object.keys(next) as (keyof ChatSummary)[]).every((k) => c[k] === next[k]) ? c : { ...c, ...next };
  };
  const list = chatsCell.get().data;
  if (list?.some((c) => c.id === id)) {
    const changed = list.map((c) => (c.id === id ? apply(c) : c));
    if (changed.some((c, i) => c !== list[i])) chatsCell.set(changed.some((c, i) => c.updated_at !== list[i].updated_at || c.pinned !== list[i].pinned) ? [...changed].sort(byRecency) : changed);
  } else if (apart.has(id)) {
    const before = apart.get(id)!;
    const after = apply(before);
    if (after !== before) setApart(new Map(apart).set(id, after));
  }
}

/** Only the summary's own fields: a chat's messages don't belong in the list. */
function summaryOf(chat: ChatSummary | ChatDetail): ChatSummary {
  const { messages: _messages, ...summary } = chat as ChatDetail;
  return summary as ChatSummary;
}

/** A chat just made or just read. `listed` is false for a design's or a motion project's. */
export function rememberChat(chat: ChatSummary | ChatDetail, listed: boolean): void {
  if (leaving.has(chat.id)) return;
  const summary = summaryOf(chat);
  if (!listed || !chatsCell.get().data) {
    if (listed) void chatsCell.refresh().catch(() => undefined);
    setApart(new Map(apart).set(chat.id, { ...apart.get(chat.id), ...summary }));
    return;
  }
  const count = "messages" in chat ? chat.messages.length : undefined;
  if (findChat(chat.id)) return patchChat(chat.id, { ...summary, ...(count === undefined ? {} : { message_count: count }) });
  chatsCell.set((list) => [{ ...summary, message_count: count ?? summary.message_count ?? 0 }, ...(list ?? [])].sort(byRecency));
}

// ── Changes ──────────────────────────────────────────────────────────────────────────────

const reason = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

async function change(id: string, patch: Partial<ChatSummary>, ask: () => Promise<ChatSummary>, failed: string): Promise<boolean> {
  const before = findChat(id);
  patchChat(id, patch);
  try {
    patchChat(id, summaryOf(await ask()));
    return true;
  } catch (e) {
    if (before) patchChat(id, Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as keyof ChatSummary]])) as Partial<ChatSummary>);
    notify({ type: "error", title: failed, description: reason(e, "") });
    return false;
  }
}

// The answer's count and streaming flag describe a bare chat row; the list knows better.
const bare = async (asked: Promise<ChatSummary>): Promise<ChatSummary> => {
  const { message_count: _count, streaming: _streaming, ...rest } = await asked;
  return rest as ChatSummary;
};

export const pinChat = (id: string, pinned: boolean) => change(id, { pinned }, () => bare(setChatPinned(id, pinned)), t("ما قدرت أثبّت المحادثة"));
export const renameChatTo = (id: string, title: string) => change(id, { title }, () => bare(renameChat(id, title)), t("ما قدرت أغيّر الاسم"));
export const archiveChat = (id: string, archived: boolean) =>
  change(
    id,
    { archived_at: archived ? new Date().toISOString() : null, ...(archived ? { pinned: false } : {}) },
    () => bare(setChatArchived(id, archived)),
    archived ? t("ما قدرت أأرشف المحادثة") : t("ما قدرت أرجّع المحادثة"),
  );
/** Throws, so the folder box can say what's wrong with the path. */
export async function moveChatFolder(id: string, path: string | null): Promise<void> {
  patchChat(id, await bare(setChatFolder(id, path)));
}

function forget(id: string): Promise<void> {
  const gone = leaving.get(id);
  if (!gone) return Promise.resolve();
  window.clearTimeout(gone.timer);
  return deleteChat(id)
    .then(() => void leaving.delete(id))
    .catch((e: unknown) => {
      leaving.delete(id);
      if ((e as { status?: number })?.status === 404) return;
      chatsCell.set((list) => [...(list ?? []), gone.chat].sort(byRecency));
      notify({ type: "error", title: t("ما قدرت أحذف المحادثة"), description: reason(e, "") });
    });
}

/** Off the list at once, really deleted a few seconds later unless the user takes it back. */
export function removeChat(id: string, onUndo?: () => void): void {
  const chat = findChat(id);
  if (!chat || leaving.has(id)) return;
  chatsCell.set((list) => (list ?? []).filter((c) => c.id !== id));
  const toast = `chat-gone-${id}`;
  leaving.set(id, { chat, timer: window.setTimeout(() => void forget(id), UNDO_MS) });
  notify({
    id: toast,
    type: "info",
    title: t("انحذفت المحادثة"),
    description: chat.title,
    duration: UNDO_MS,
    action: {
      label: t("تراجع"),
      onClick: () => {
        const gone = leaving.get(id);
        dismissToast(toast);
        if (!gone) return;
        window.clearTimeout(gone.timer);
        leaving.delete(id);
        chatsCell.set((list) => [...(list ?? []), gone.chat].sort(byRecency));
        onUndo?.();
      },
    },
  });
}

export const isLeaving = (id: string): boolean => leaving.has(id);

// Closing the window doesn't bring a deleted chat back.
if (typeof window !== "undefined") window.addEventListener("pagehide", () => [...leaving.keys()].forEach((id) => void forget(id)));

// ── Replies written while the user is elsewhere ──────────────────────────────────────────

/** Chats some page is following word by word: they report their own end. */
const followed = new Map<string, number>();

export function followChat(id: string): () => void {
  followed.set(id, (followed.get(id) ?? 0) + 1);
  return () => {
    const left = (followed.get(id) ?? 1) - 1;
    if (left > 0) followed.set(id, left);
    else followed.delete(id);
  };
}

const POLL_MS = 2500;

/** Mounted once (the shell): puts out the "writing" dot of a reply nobody is watching when
 *  it's done, and says so. */
export function useChatWatcher(open: (path: string) => void): void {
  const { data } = useCell(chatsCell, { maxAge: 10_000 });
  const waiting = (data ?? []).filter((c) => c.streaming).map((c) => c.id).join(" ");
  useEffect(() => {
    if (!waiting) return;
    const look = async () => {
      const mine = waiting.split(" ").filter((id) => !followed.has(id));
      if (!mine.length) return;
      const active = await quietly(() => activeChats()).catch(() => null);
      if (!active) return;
      const done = mine.filter((id) => !active.includes(id) && !followed.has(id));
      if (!done.length) return;
      done.forEach((id) => patchChat(id, { streaming: false }));
      for (const id of done) {
        const title = findChat(id)?.title ?? t("محادثة");
        void announceDone(t("رفيق خلّص الرد"), title);
        const toast = `chat-done-${id}`;
        notify({
          id: toast,
          type: "success",
          title: t("رفيق خلّص الرد"),
          description: title,
          action: {
            label: t("افتحها"),
            onClick: () => {
              dismissToast(toast);
              open(`/chat/${id}`);
            },
          },
        });
      }
      void chatsCell.refresh().catch(() => undefined);
    };
    const timer = window.setInterval(() => void look(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, open]);
}
