/**
 * One open conversation: its messages, the reply being written into it, and what happens when
 * something is sent, stopped, retried or cut off.
 *
 * It lives outside React on purpose. A chat keeps its session when the user looks at another
 * one, so coming back shows it at once, and an answer that arrives late can only ever change
 * the chat it belongs to. The page draws a session and calls it; it holds no chat state itself.
 */

import {
  attachChatStream,
  deleteChatMessage,
  getChat,
  quietly,
  resolveChatPermission,
  sendChatMessage,
  setBookmark,
  stopChat,
  truncateChatFrom,
  type ChatStreamEvent,
} from "../../lib/api";
import { addUploaded, clearUploads, moveUploads } from "../../components/Attachments";
import { announceDone } from "../../lib/background";
import { reuse } from "../../lib/cached";
import { showGuide } from "../../lib/guides";
import type { PermissionAnswer } from "../../lib/permissions";
import { parseUtc } from "../../lib/time";
import { notify } from "../../lib/toast";
import type { Attachment, ChatDetail, ChatMessage } from "../../lib/types";
import { t } from "../../i18n";
import { findChat, followChat, patchChat, rememberChat } from "./chatStore";
import { applyEvent, textOf, type Draft } from "./draft";
import { LiveDraft } from "./liveDraft";
import { addUnsent, moveUnsent, readUnsent, writeUnsent } from "./unsent";

export type SessionMode = "chat" | "design" | "motion";

export interface ChatError {
  text: string;
  /** The provider's own words, behind a button. */
  detail?: string | null;
  /** What "try again" would do: ask again, read the chat again, or pick the reply back up. */
  retry?: "reply" | "load";
}

export interface QueuedMessage {
  id: string;
  text: string;
  attachments: Attachment[];
}

export interface ChatState {
  messages: ChatMessage[];
  /** The messages are the chat's own (not still on their way). */
  loaded: boolean;
  /** The agent has no such chat. */
  missing: boolean;
  /** A message is going out, or its reply is being written. */
  streaming: boolean;
  error: ChatError | null;
  /** Written while a reply was running: sent one by one after it. */
  queue: QueuedMessage[];
  /** The question whose new wording is in the box. */
  editing: ChatMessage | null;
  /** The model writing now; changing the picker mid-reply doesn't rename it. */
  writer: string | null;
  /** The model picked by hand here; null follows the chat's own. */
  picked: string | null;
  /** The folder a chat that doesn't exist yet will work in. */
  folder: string | null;
}

export interface SendOptions {
  noRoute?: boolean;
  /** Sent in place of this message: it and everything after it go away first. */
  replace?: string;
}

const EMPTY: Draft = { parts: [], reasoning: "" };
/** Waits between tries to pick a reply back up after the connection drops (ms). */
const RECONNECT = [300, 700, 1500, 3000, 5000, 8000, 8000];

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError";
const weight = (d: Draft | null) => (d ? textOf(d.parts).length + d.reasoning.length + d.parts.length : 0);

function errorOf(e: unknown, fallback: string): ChatError {
  const detail = (e as { detail?: string } | null)?.detail ?? null;
  return { text: e instanceof Error && e.message ? e.message : fallback, detail };
}

/** A message the agent knows about, not one this page shows ahead of it. */
export const isStored = (m: ChatMessage) => !m.id.startsWith("temp-") && !m.id.startsWith("partial-");

let count = 0;

export class ChatSession {
  /** Stays the same when a new chat gets its id: what the page keys on. */
  readonly uid = `s${(count += 1)}`;
  readonly live = new LiveDraft();
  /** The row each saved message was first shown in, so it isn't built again under its new id. */
  readonly rowKeys = new Map<string, string>();
  /** The model the next message goes to (the page keeps it current). */
  model = "";
  /** Makes the chat behind a session that has none yet. */
  create: (() => Promise<ChatDetail>) | null = null;
  /** The host page's kickoff went out already. */
  kicked = false;
  /** What was in the box when an old question took its place. */
  private held = "";

  private state: ChatState;
  private listeners = new Set<() => void>();
  private doneListeners = new Set<() => void>();
  private createdListeners = new Set<(id: string) => void>();
  private watchers = 0;
  private controller: AbortController | null = null;
  private leaveTimer: number | undefined;
  private loading: Promise<void> | null = null;

  constructor(
    public key: string,
    public id: string | null,
    readonly mode: SessionMode,
  ) {
    this.state = { messages: [], loaded: id === null, missing: false, streaming: false, error: null, queue: [], editing: null, writer: null, picked: null, folder: null };
  }

  get = (): ChatState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  onDone = (listener: () => void): (() => void) => {
    this.doneListeners.add(listener);
    return () => this.doneListeners.delete(listener);
  };
  onCreated = (listener: (id: string) => void): (() => void) => {
    this.createdListeners.add(listener);
    return () => this.createdListeners.delete(listener);
  };

  get following(): boolean {
    return this.controller !== null;
  }
  /** Nothing here would be lost by dropping it from memory. */
  get idle(): boolean {
    return this.watchers === 0 && !this.following && !this.state.queue.length && !this.state.editing;
  }

  put(patch: Partial<ChatState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private messages(change: (messages: ChatMessage[]) => ChatMessage[]): void {
    this.put({ messages: change(this.state.messages) });
  }

  // ── On screen or not ────────────────────────────────────────────────────────────────

  /** The page shows this chat until the returned function is called. */
  watch = (): (() => void) => {
    this.watchers += 1;
    window.clearTimeout(this.leaveTimer);
    if (this.id && !this.following) void this.refresh();
    return () => {
      this.watchers -= 1;
      if (this.watchers) return;
      // Looking away only stops the watching: the agent goes on writing and saves the reply.
      // Not at once: the page may just be moving the chat to another place.
      this.leaveTimer = window.setTimeout(() => {
        if (this.watchers || this.state.queue.length) return;
        this.controller?.abort();
        this.controller = null;
      }, 300);
    };
  };

  /** Reads the chat again. Leaves it alone while a reply is being followed. */
  refresh = (): Promise<void> => {
    if (!this.id || this.following) return Promise.resolve();
    if (this.loading) return this.loading;
    const id = this.id;
    const ask = () => getChat(id);
    this.loading = (this.state.loaded ? quietly(ask) : ask())
      .then((chat) => {
        this.loading = null;
        if (!this.following) this.take(chat);
      })
      .catch((e: unknown) => {
        this.loading = null;
        if (this.following) return;
        if ((e as { status?: number })?.status === 404) return this.put({ missing: true, loaded: true, streaming: false });
        // What's here already is better than an error over it.
        if (!this.state.loaded) this.put({ error: { ...errorOf(e, t("ما قدرت أفتح المحادثة")), retry: "load" } });
      });
    return this.loading;
  };

  /** The chat as the agent has it, and its reply if one is being written. */
  private take(chat: ChatDetail): void {
    rememberChat(chat, this.mode === "chat");
    const messages = reuse(this.state.messages, chat.messages);
    const error = this.state.error?.retry === "load" ? null : this.state.error;
    if (chat.streaming) {
      this.put({ messages, loaded: true, error, streaming: true, writer: this.state.writer ?? chat.model_id ?? null });
      if (!this.live.get()) this.live.set(EMPTY);
      void this.follow((on, signal) => attachChatStream(chat.id, on, signal));
      return;
    }
    this.live.set(null);
    this.put({ messages, loaded: true, error, streaming: false, writer: null });
    if (!error) this.next();
  }

  // ── Sending ─────────────────────────────────────────────────────────────────────────

  /**
   * Sends a message, or lines it up when a reply is running. Whatever stops it from reaching
   * the agent, the words and the files go back in the box.
   */
  send = async (text: string, attachments: Attachment[] = [], { noRoute = false, replace }: SendOptions = {}): Promise<void> => {
    const content = text.trim();
    if ((!content && !attachments.length) || !this.model) return;
    if (this.state.streaming) {
      this.put({ queue: [...this.state.queue, { id: `q-${Date.now()}-${this.state.queue.length}`, text: content, attachments }] });
      return;
    }
    const before = this.state.messages;
    const at = replace ? before.findIndex((m) => m.id === replace) : -1;
    const kept = at < 0 ? before : before.slice(0, at);
    const temp: ChatMessage = { id: `temp-${Date.now()}`, role: "user", content, attachments, created_at: new Date().toISOString() };
    const model = this.model;
    this.live.startedAt = Date.now();
    this.live.set(EMPTY);
    this.put({ streaming: true, error: null, editing: null, writer: model, messages: [...kept, temp], loaded: true });

    /** Back to how it was: `messages` on screen, the words in the box. */
    const undo = (messages: ChatMessage[], error: ChatError) => {
      this.live.set(null);
      this.put({ streaming: false, writer: null, messages, error, editing: messages.find((m) => m.id === replace) ?? null });
      addUnsent(this.key, content);
      addUploaded(this.key, attachments);
    };

    if (!this.id) {
      try {
        if (!this.create) throw new Error(t("ما قدرت أبدأ محادثة"));
        this.became(await this.create());
      } catch (e) {
        return undo(before, errorOf(e, t("ما قدرت أبدأ محادثة")));
      }
    }
    const id = this.id!;
    if (replace && at >= 0) {
      try {
        await truncateChatFrom(id, replace);
      } catch (e) {
        // Gone from the agent already (a question that never got there): nothing to take back.
        if ((e as { status?: number })?.status !== 404) return undo(before, errorOf(e, t("ما قدرت أعدّل الرسالة")));
      }
    }
    const known = new Set(kept.map((m) => m.id));
    const ids = attachments.map((a) => a.id);
    const failed = await this.follow((on, signal) => sendChatMessage(id, content, model, ids, on, signal, noRoute), temp.id);
    if (!failed) return;
    // No answer came back, but the message may have got there: the chat itself says.
    const chat = await quietly(() => getChat(id)).catch(() => null);
    if (this.following) return;
    if (chat?.messages.some((m) => m.role === "user" && m.content === content && !known.has(m.id))) return this.take(chat);
    undo(chat ? reuse(kept, chat.messages) : kept, errorOf(failed, t("ما انبعتت الرسالة")));
  };

  /** A chat now exists for this session. */
  private became(chat: ChatDetail): void {
    const from = this.key;
    this.id = chat.id;
    this.key = chat.id;
    if (sessions.get(from) === this) sessions.delete(from);
    sessions.set(chat.id, this);
    moveUnsent(from, chat.id);
    moveUploads(from, chat.id);
    rememberChat(chat, this.mode === "chat");
    this.put({ folder: null });
    this.createdListeners.forEach((l) => l(chat.id));
  }

  /** The first queued message goes out once nothing is running. */
  private next(): void {
    const [first, ...rest] = this.state.queue;
    if (!first || this.state.streaming) return;
    this.put({ queue: rest });
    void this.send(first.text, first.attachments);
  }

  /** Sends the waiting messages now (after an error they wait for the user's word). */
  sendQueued = (): void => this.next();

  /** Takes a waiting message out of the line; `edit` puts its words back in the box. */
  unqueue = (id: string, edit = false): void => {
    const item = this.state.queue.find((q) => q.id === id);
    if (!item) return;
    this.put({ queue: this.state.queue.filter((q) => q.id !== id) });
    if (!edit) return;
    addUnsent(this.key, item.text);
    addUploaded(this.key, item.attachments);
  };

  /** Puts an old question back in the box. Nothing is removed until the new wording is sent. */
  edit = (message: ChatMessage): void => {
    if (this.state.streaming) return;
    if (!this.state.editing) this.held = readUnsent(this.key);
    writeUnsent(this.key, message.content);
    addUploaded(this.key, message.attachments ?? []);
    this.put({ editing: message });
  };

  /** Leaves the old question as it was; what was in the box before comes back. */
  cancelEdit = (): void => {
    if (!this.state.editing) return;
    clearUploads(this.key);
    writeUnsent(this.key, this.held);
    this.held = "";
    this.put({ editing: null });
  };

  /** What the box holds goes out: a new message, or the new wording of an old one. */
  submit = (text: string, attachments: Attachment[]): void => {
    if (!this.model) return;
    const editing = this.state.editing;
    clearUploads(this.key);
    writeUnsent(this.key, editing ? this.held : "");
    this.held = "";
    void this.send(text, attachments, { replace: editing?.id });
  };

  /** Asks the last question again; its answer, if it had one, gives way to the new one. */
  retry = async (noRoute = false): Promise<void> => {
    if (this.state.streaming) return;
    const last = this.state.messages.findLast((m) => m.role === "user");
    if (last) await this.send(last.content, last.attachments ?? [], { noRoute, replace: last.id });
  };

  // ── The reply ───────────────────────────────────────────────────────────────────────

  /**
   * Follows one reply to its end — one just sent (`temp` is its message), or one already in
   * progress. If the connection drops it picks the reply back up by itself. Resolves to the
   * reason when the message never got an answer from the agent.
   */
  private async follow(
    run: (onEvent: (event: ChatStreamEvent) => void, signal: AbortSignal) => Promise<unknown>,
    temp?: string,
  ): Promise<unknown> {
    const id = this.id!;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const release = followChat(id);
    let started = false;
    let end: "done" | "stopped" | null = null;
    let complained = false;
    let partial = EMPTY;
    // A replay starts from the first word: it shows once it has caught up with the screen.
    let floor = weight(this.live.get());

    const onEvent = (event: ChatStreamEvent) => {
      if (controller.signal.aborted) return;
      switch (event.type) {
        case "start": {
          started = true;
          const saved = event.user_message;
          const fresh = !this.state.messages.some((m) => m.id === saved.id);
          if (temp && fresh) {
            // The saved message keeps the row it was sent in, so it doesn't land twice.
            this.rowKeys.set(saved.id, temp);
            this.messages((all) => all.map((m) => (m.id === temp ? saved : m)));
          } else {
            this.live.startedAt = parseUtc(saved.created_at).getTime();
            if (fresh) this.messages((all) => [...all, saved]);
          }
          patchChat(id, (c) => ({
            title: event.title,
            streaming: true,
            archived_at: null,
            ...(temp && this.state.writer ? { model_id: this.state.writer } : {}),
            ...(temp ? { updated_at: saved.created_at, message_count: this.state.messages.length } : { message_count: c.message_count }),
          }));
          // Left before it even started: the agent has it now, and the list says when it's done.
          if (!this.watchers && !this.state.queue.length) this.close();
          return;
        }
        case "done":
          end = "done";
          this.live.set(null);
          this.put({ messages: [...this.state.messages.filter((m) => m.id !== event.message.id), event.message] });
          this.announce(event.message.content);
          return;
        case "stopped":
          end = "stopped";
          this.live.set(null);
          return;
        case "error":
          complained = true;
          this.put({ error: { text: event.message, detail: event.detail, retry: "reply" } });
          showGuide({ kind: event.kind, provider: event.provider });
          return;
        default:
          partial = applyEvent(partial, event);
          if (weight(partial) < floor && event.type !== "retract") return;
          floor = 0;
          this.live.set(partial);
      }
    };

    const over = () => {
      release();
      if (this.controller === controller) this.controller = null;
    };

    for (let tries = 0; ; tries++) {
      let failure: unknown = null;
      let writing: unknown = true;
      try {
        writing = await run(onEvent, controller.signal);
      } catch (e) {
        failure = e;
      }
      // Someone else follows this chat now, or nobody watches it: the state isn't ours.
      if (controller.signal.aborted || isAbort(failure)) {
        release();
        return null;
      }
      if (end || complained) break;
      if (temp && !started) {
        over();
        return failure ?? new Error(t("ما انبعتت الرسالة"));
      }
      // Nothing is being written any more: what was written is saved.
      if (writing === false) break;
      if (tries >= RECONNECT.length) {
        over();
        this.keepPartial();
        this.live.set(null);
        this.put({ streaming: false, writer: null, error: { text: t("انقطع الاتصال برفيق بنص الرد. الرد ممكن يكون كمّل لحاله."), retry: "load" } });
        return null;
      }
      this.live.set({ ...(this.live.get() ?? EMPTY), offline: true });
      await wait(RECONNECT[tries]);
      if (controller.signal.aborted) {
        release();
        return null;
      }
      started = true;
      partial = EMPTY;
      floor = weight(this.live.get());
      run = (on, signal) => attachChatStream(id, on, signal);
    }

    over();
    patchChat(id, { streaming: false, message_count: this.state.messages.length });
    if (end) {
      this.live.set(null);
      this.put({ streaming: false, writer: null });
      if (end === "done") this.doneListeners.forEach((l) => l());
      // An error leaves the line waiting: the next message would most likely fail the same way.
      if (!complained) this.next();
      return null;
    }
    // It ended without its saved form: the chat has it.
    const chat = await quietly(() => getChat(id)).catch(() => null);
    if (this.following) return null;
    if (chat && !chat.streaming) {
      this.live.set(null);
      this.put({ messages: reuse(this.state.messages, chat.messages), streaming: false, writer: null });
      this.doneListeners.forEach((l) => l());
      if (!complained) this.next();
    } else if (chat) this.take(chat);
    else {
      this.keepPartial();
      this.live.set(null);
      this.put({ streaming: false, writer: null });
    }
    return null;
  }

  /** The words on screen stay there, as a message of their own, when their saved form can't be had. */
  private keepPartial(): void {
    const draft = this.live.get();
    if (!draft?.parts.length) return;
    this.messages((all) => [
      ...all,
      {
        id: `partial-${Date.now()}`,
        role: "assistant",
        content: textOf(draft.parts),
        parts: draft.parts.map((p) => (p.kind === "permission" && p.resolution === "pending" ? { ...p, resolution: "denied" as const } : p)),
        reasoning: draft.reasoning,
        created_at: new Date().toISOString(),
      },
    ]);
  }

  /** Away from the window while it worked: a Windows notification and a taskbar flash. */
  private announce(text: string): void {
    void announceDone(this.mode === "design" ? t("التصميم جاهز") : t("رفيق خلّص الرد"), text);
  }

  /** Stops the reply in the agent; it then sends back what it saved, which ends the stream. */
  stop = async (): Promise<void> => {
    // Pressed before the agent has even started: it takes a moment to have something to stop.
    for (let tries = 0; tries < 12 && this.state.streaming; tries++) {
      try {
        if (this.id && (await stopChat(this.id))) return;
      } catch (e) {
        notify({ type: "error", title: t("ما قدرت أوقف الرد"), description: errorOf(e, "").text });
        return;
      }
      await wait(250);
    }
    if (this.state.streaming) {
      this.controller?.abort();
      this.controller = null;
      await this.refresh();
    }
  };

  /** The card changes only when the agent has taken the answer (it comes back in the stream). */
  resolve = async (requestId: string, answer: PermissionAnswer): Promise<boolean> => {
    if (!this.id) return false;
    try {
      if (await resolveChatPermission(this.id, requestId, answer)) return true;
      notify({ type: "info", title: t("الرد ما عاد عم يستنى هالإذن.") });
    } catch (e) {
      notify({ type: "error", title: t("ما وصل جوابك لرفيق، جرّب كمان مرة"), description: errorOf(e, "").text });
    }
    return false;
  };

  // ── Its messages ────────────────────────────────────────────────────────────────────

  /** Star a message (or take the star off): shown at once, put back if the agent says no. */
  bookmark = async (message: ChatMessage, on: boolean): Promise<void> => {
    if (!this.id) return;
    const mark = (value: string | null) => this.messages((all) => all.map((m) => (m.id === message.id ? { ...m, bookmarked_at: value } : m)));
    mark(on ? new Date().toISOString() : null);
    try {
      mark((await setBookmark(this.id, message.id, on)).bookmarked_at ?? null);
    } catch (e) {
      mark(message.bookmarked_at ?? null);
      notify({ type: "error", title: t("ما قدرت أعلّم الرسالة"), description: errorOf(e, "").text });
    }
  };

  /** Drops one message (a reply that failed and says nothing). */
  drop = async (message: ChatMessage): Promise<void> => {
    if (this.id && isStored(message)) await deleteChatMessage(this.id, message.id);
    this.messages((all) => all.filter((m) => m.id !== message.id));
  };

  close(): void {
    this.controller?.abort();
    this.controller = null;
  }
}

// ── The sessions there are ────────────────────────────────────────────────────────────────

const sessions = new Map<string, ChatSession>();
/** Chats kept in memory after the user left them. */
const KEEP = 16;

/** The session of a chat (`id`), or of one that doesn't exist yet (`key` says which box). */
export function sessionFor(key: string, id: string | null, mode: SessionMode = "chat"): ChatSession {
  const found = sessions.get(key);
  if (found) {
    // the most recent ones last
    sessions.delete(key);
    sessions.set(key, found);
    return found;
  }
  const made = new ChatSession(key, id, mode);
  sessions.set(key, made);
  let extra = sessions.size - KEEP;
  for (const [k, s] of sessions) {
    if (extra <= 0) break;
    if (s === made || !s.idle) continue;
    sessions.delete(k);
    extra -= 1;
  }
  return made;
}

/** The chat was deleted: nothing of it stays. */
export function forgetSession(id: string): void {
  sessions.get(id)?.close();
  sessions.delete(id);
}

/** Whether a chat's row says it is being written right now. */
export const isWriting = (id: string): boolean => Boolean(findChat(id)?.streaming);

// Messages still in line when the window closes wait in their box for next time.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const s of sessions.values()) for (const q of s.get().queue) addUnsent(s.key, q.text);
  });
}
