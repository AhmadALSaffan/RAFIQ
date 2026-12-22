/**
 * The chat page: the list of conversations, the one that's open, and any beside it.
 *
 * A conversation itself is `ChatView` drawing a `ChatSession` (session.ts) — this file only
 * decides which sessions are on screen. The page stays put while the user moves between
 * chats; only the conversation in the middle changes.
 *
 * The designs and motion pages embed a single conversation beside their preview, which is
 * why it takes an explicit chat id and can drop the list and the header.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import type { ChatMessage } from "../../lib/types";
import { DEFAULT_LAYOUT, LIST_MAX, LIST_MIN, setLayout, useLayout } from "../../lib/layout";
import { RAIL, TOPBAR } from "../../components/Shell";
import { takeChatSend } from "../../lib/handoff";
import { easeOutExpo } from "../../lib/motion";
import { ChatList } from "../../components/ChatList";
import { Resizer } from "../../components/Resizer";
import type { ChatMode } from "../../components/ComposerMenus";
import { useWorkspaces } from "../../lib/workspace";
import { useCell } from "../../lib/cached";
import { modelsCell } from "../../lib/lists";
import { notify } from "../../lib/toast";
import { t } from "../../i18n";
import { archiveChat, pinChat, removeChat, renameChatTo, useChats } from "./chatStore";
import { ChatView } from "./ChatView";
import { forgetSession, sessionFor } from "./session";
import { chatsThatFit, PANE_MIN, SplitMenu, useSplit, type Pane } from "./split";

export interface EmbeddedChatProps {
  chatId?: string;
  embedded?: boolean;
  /** Sent once, automatically, when the chat opens empty — the design kickoff. */
  autoSend?: string;
  onReplyDone?: () => void;
  /** A message the host page sends on the user's behalf (a button press); a new `id` sends again. */
  sendRequest?: { id: number; text: string } | null;
  /** Which screen it's on: decides what `/` offers. */
  mode?: ChatMode;
  /** The host page runs its own commands (export, preview, hand off); true = handled. */
  onHostCommand?: (id: string) => boolean;
  /** What goes under a saved reply, if anything (the design page's undo and compare). */
  replyFooter?: (message: ChatMessage) => React.ReactNode;
  /** The text of the reply being written, as it streams (null when none is) — the design page
   *  shows the page assembling from it. */
  onDraftText?: (text: string | null) => void;
}

export function ChatPage(props: EmbeddedChatProps = {}) {
  return props.embedded ? <EmbeddedChat {...props} /> : <Chats />;
}

/** One conversation inside another page. */
function EmbeddedChat({ chatId, mode = "chat", embedded: _embedded, ...host }: EmbeddedChatProps) {
  const session = useMemo(() => (chatId ? sessionFor(chatId, chatId, mode) : null), [chatId, mode]);
  return session && <ChatView key={session.uid} session={session} {...host} />;
}

function Chats() {
  const { id: routeId } = useParams<{ id: string }>();
  const { currentId: workspaceId } = useWorkspaces();
  const { chats, loading } = useChats(workspaceId);
  const { data: models } = useCell(modelsCell);
  const layout = useLayout();
  const [listOpen, setListOpen] = useState(false);

  // `navigate` is a new function after every move; the list must not be drawn again for it.
  const navigate = useNavigate();
  const go = useRef(navigate);
  useLayoutEffect(() => {
    go.current = navigate;
  });

  const session = useMemo(() => sessionFor(routeId ?? "new", routeId ?? null), [routeId]);
  // Started from the home screen's box (or the first-run welcome): sent as soon as a model is
  // ready, in the folder picked there.
  const [handoff] = useState(takeChatSend);
  const [first] = useState(session);

  useEffect(() => session.onCreated((id) => void go.current(`/chat/${id}`, { replace: true })), [session]);

  // Room for the conversations, whatever the list and the window leave.
  const area = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(() => chatsThatFit(window.innerWidth - RAIL - (layout.listHidden ? 0 : layout.list)));
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setFit(chatsThatFit(el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const split = useSplit(routeId, fit);
  const { forget } = split;

  const open = useCallback((id: string, messageId?: string) => {
    setListOpen(false);
    void go.current(messageId ? `/chat/${id}?m=${encodeURIComponent(messageId)}` : `/chat/${id}`);
  }, []);
  const startNew = useCallback(() => {
    setListOpen(false);
    void go.current("/chat");
  }, []);
  const current = useRef(routeId);
  useLayoutEffect(() => {
    current.current = routeId;
  });
  const remove = useCallback(
    (id: string) => {
      const wasOpen = current.current === id;
      removeChat(id, () => wasOpen && !current.current && open(id));
      forget(id);
      forgetSession(id);
      if (wasOpen) void go.current("/chat", { replace: true });
    },
    [forget, open],
  );
  const rename = useCallback((id: string, title: string) => void renameChatTo(id, title), []);
  const pin = useCallback((id: string, pinned: boolean) => void pinChat(id, pinned), []);
  const archive = useCallback((id: string, archived: boolean) => void archiveChat(id, archived), []);
  const openList = useCallback(() => setListOpen(true), []);
  const missing = useCallback(() => {
    notify({ type: "info", title: t("هالمحادثة ما عادت موجودة.") });
    void go.current("/chat", { replace: true });
  }, []);

  const list = (className: string) => (
    <ChatList
      chats={chats}
      models={models}
      loading={loading}
      activeId={routeId}
      workspaceId={workspaceId}
      onNew={startNew}
      onOpen={open}
      onDelete={remove}
      onRename={rename}
      onPin={pin}
      onArchive={archive}
      className={className}
      width={layout.list}
    />
  );

  return (
    <div className="flex h-full">
      {!layout.listHidden && (
        <>
          {list("hidden lg:flex")}
          <div className="hidden lg:flex">
            <Resizer
              value={layout.list}
              min={LIST_MIN}
              max={LIST_MAX}
              onChange={(width) => setLayout({ list: width })}
              onDoubleClick={() => setLayout({ list: DEFAULT_LAYOUT.list })}
              label={t("عرض قائمة المحادثات")}
            />
          </div>
        </>
      )}

      {/* Narrow windows — and whenever the docked list is hidden by choice — the list
          lives in a drawer that slides out from the nav side. */}
      <AnimatePresence>
        {listOpen && (
          <>
            <motion.div
              className={`fixed inset-0 ${layout.listHidden ? "" : "lg:hidden"}`}
              style={{ zIndex: "var(--z-index-modal-backdrop)" as unknown as number, background: "rgba(0,0,0,0.25)" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setListOpen(false)}
            />
            <motion.div
              className={`fixed bottom-0 flex ${layout.listHidden ? "" : "lg:hidden"}`}
              style={{ zIndex: "var(--z-index-modal)" as unknown as number, top: TOPBAR, insetInlineStart: RAIL }}
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0, transition: { duration: 0.18 } }}
              transition={{ duration: 0.32, ease: easeOutExpo }}
            >
              {list("flex")}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <div ref={area} className={`flex min-w-0 flex-1 ${split.panes.length ? "overflow-x-auto overflow-y-hidden" : ""}`}>
        <ChatView
          key={session.uid}
          session={session}
          main
          handoff={session === first ? handoff : null}
          shared={split.panes.length > 0}
          onOpenList={openList}
          listHidden={layout.listHidden}
          onMissing={missing}
          headerEnd={
            <SplitMenu
              chats={chats}
              openIds={[routeId, ...split.panes.map((p) => p.id)]}
              full={split.full}
              narrow={split.narrow}
              onOpen={split.open}
            />
          }
        />

        {/* The chats open beside this one, each a whole chat of its own. */}
        <AnimatePresence initial={false}>
          {split.panes.map((p) => (
            <motion.div
              key={p.slot}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}
              transition={{ duration: 0.3, ease: easeOutExpo }}
              className="flex flex-1 border-s"
              style={{ borderColor: "var(--color-border)", minWidth: Math.min(PANE_MIN, 300) }}
            >
              <PaneChat pane={p} onClose={split.close} onCreated={split.created} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A conversation beside the main one. A new one gets its own box until its first message. */
function PaneChat({ pane, onClose, onCreated }: { pane: Pane; onClose: (slot: string) => void; onCreated: (slot: string, id: string) => void }) {
  const session = useMemo(() => sessionFor(pane.id ?? `pane-${pane.slot}`, pane.id), [pane.id, pane.slot]);
  useEffect(() => session.onCreated((id) => onCreated(pane.slot, id)), [session, pane.slot, onCreated]);
  const close = useCallback(() => onClose(pane.slot), [onClose, pane.slot]);
  return <ChatView key={session.uid} session={session} shared onClosePane={close} onMissing={close} />;
}
