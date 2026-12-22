/**
 * Chats side by side: the chat page can show up to four conversations at once — the one in
 * the address (with the list and the header) and up to three more beside it, each a full chat
 * of its own (the same embedded `ChatPage` the designs page uses). Which ones are open is
 * remembered, so they're still there next time.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MenuPanel, useGlide } from "../../components/MenuPanel";
import type { ChatSummary } from "../../lib/types";
import { PlusIcon, SplitIcon } from "../../components/Icons";
import { timeAgo } from "../../lib/time";
import { TokenText } from "../../components/TokenText";
import { t } from "../../i18n";

/** The most conversations on screen at once, the main one included. */
export const MAX_CHATS = 4;
const KEY = "rafiq-chat-split";
/** The narrowest a conversation can be and still be worth reading. */
export const PANE_MIN = 320;

/** How many conversations fit side by side in `width` pixels. */
export function chatsThatFit(width: number): number {
  return Math.max(1, Math.min(MAX_CHATS, Math.floor(width / PANE_MIN)));
}

/** One chat beside the main one. `id` is null until a new chat's first message creates it;
 *  `slot` stays the same through that, so the pane isn't rebuilt when it gets its id. */
export type Pane = { slot: string; id: string | null };

function load(): Pane[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is Pane => p && typeof p.slot === "string" && (typeof p.id === "string" || p.id === null))
      .filter((p) => p.id !== null)
      .slice(0, MAX_CHATS - 1);
  } catch {
    return [];
  }
}

function save(panes: Pane[]) {
  try {
    // A pane still waiting for its first message has nothing to come back to.
    localStorage.setItem(KEY, JSON.stringify(panes.filter((p) => p.id)));
  } catch {
    // convenience only
  }
}

export function newSlot(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** The chats open beside the main one, and the ways to change them. `fit` is how many
 *  conversations the window has room for: the rest wait, and come back when it's wider. */
export function useSplit(mainId: string | undefined, fit: number) {
  const [panes, setPanes] = useState<Pane[]>(load);
  useEffect(() => save(panes), [panes]);

  // The chat that becomes the main one leaves its pane: the same chat isn't shown twice.
  useEffect(() => {
    if (mainId) setPanes((prev) => (prev.some((p) => p.id === mainId) ? prev.filter((p) => p.id !== mainId) : prev));
  }, [mainId]);

  const open = useCallback(
    (id: string | null) =>
      setPanes((prev) => {
        if (id && (id === mainId || prev.some((p) => p.id === id))) return prev;
        if (prev.length >= MAX_CHATS - 1) return prev;
        const pane = { slot: newSlot(), id };
        // Before any that are waiting for room, so it's the one that shows.
        return [...prev.slice(0, fit - 1), pane, ...prev.slice(fit - 1)];
      }),
    [mainId, fit],
  );
  const close = useCallback((slot: string) => setPanes((prev) => prev.filter((p) => p.slot !== slot)), []);
  const created = useCallback((slot: string, id: string) => setPanes((prev) => prev.map((p) => (p.slot === slot ? { ...p, id } : p))), []);
  // A chat deleted elsewhere closes its pane.
  const forget = useCallback((id: string) => setPanes((prev) => prev.filter((p) => p.id !== id)), []);

  const shown = panes.slice(0, fit - 1);
  return { panes: shown, open, close, created, forget, full: shown.length >= fit - 1 || panes.length >= MAX_CHATS - 1, narrow: fit < MAX_CHATS };
}

/** Header button: open another chat beside this one — a new one, or one from the list. */
export function SplitMenu({
  chats,
  openIds,
  full,
  narrow,
  onOpen,
}: {
  chats: ChatSummary[];
  /** Already on screen: left out of the list. */
  openIds: (string | undefined | null)[];
  full: boolean;
  /** Full because the window is narrow, not because of the limit. */
  narrow: boolean;
  onOpen: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { list, props: glide } = useGlide<HTMLDivElement>();
  const recent = chats.filter((c) => !c.archived_at && !openIds.includes(c.id)).slice(0, 8);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const pick = (id: string | null) => {
    setOpen(false);
    onOpen(id);
  };
  const label = full && narrow ? t("ما في مكان لمحادثة كمان، وسّع النافذة") : full ? t("فاتح {0} محادثات، هاد الحد", { 0: MAX_CHATS }) : t("افتح محادثة جنبها");

  return (
    <div ref={ref} className="relative shrink-0">
      <motion.button
        type="button"
        whileTap={full ? undefined : { scale: 0.94 }}
        onClick={() => !full && setOpen((v) => !v)}
        disabled={full}
        aria-expanded={open}
        aria-label={label}
        title={label}
        className="flex items-center rounded-[8px] p-1.5 transition-colors enabled:hover:bg-[var(--color-surface-2)] disabled:opacity-40"
        style={{ color: open ? "var(--color-ink)" : "var(--color-ink-muted)", background: open ? "var(--color-surface)" : undefined }}
      >
        <SplitIcon className="h-4 w-4" />
      </motion.button>
      <AnimatePresence>
        {open && (
          <MenuPanel ref={list} {...glide} className="glide end-0 top-full mt-2 max-h-96 w-72 overflow-y-auto" role="menu">
            <p className="px-2 pb-1 pt-1 text-[11px] font-medium" style={{ color: "var(--color-ink-muted)" }}>
              {t("افتح محادثة جنبها")}
            </p>
            <button
              role="menuitem"
              onClick={() => pick(null)}
              className="menu-row"
            >
              <PlusIcon className="h-4 w-4 shrink-0" style={{ color: "var(--color-accent)" }} />
              {t("محادثة جديدة")}
            </button>
            {recent.length > 0 && <div className="menu-line" />}
            {recent.map((c) => (
              <button
                key={c.id}
                role="menuitem"
                onClick={() => pick(c.id)}
                className="menu-row menu-row-2"
              >
                <span className="w-full truncate text-sm" dir="auto">
                  <TokenText text={c.title} />
                </span>
                <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  {timeAgo(c.updated_at)}
                </span>
              </button>
            ))}
          </MenuPanel>
        )}
      </AnimatePresence>
    </div>
  );
}
