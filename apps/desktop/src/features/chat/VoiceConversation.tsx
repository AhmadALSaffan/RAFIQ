/**
 * The voice conversation: talk, Rafiq answers out loud, and it listens again — no typing,
 * no buttons in between. It listens until the user stops talking, sends what they said as
 * an ordinary message, reads the reply sentence by sentence as it's written, and goes back to
 * listening. The whole conversation stays in the chat as text.
 */

import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { transcribe } from "../../lib/api";
import { listenOnce } from "../../lib/voiceInput";
import { speakAsItComes, stopSpeaking } from "../../lib/speech";
import { HeadphonesIcon, XIcon } from "../../components/Icons";
import { easeOutExpo } from "../../lib/motion";
import { t } from "../../i18n";
import { textOf } from "./draft";
import type { ChatSession } from "./session";

type Phase = "listening" | "understanding" | "thinking" | "speaking";

export function VoiceConversation({ session, onClose }: { session: ChatSession; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>("listening");
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const listening = useRef<AbortController | null>(null);
  const alive = useRef(true);

  async function listen() {
    if (!alive.current) return;
    listening.current?.abort();
    setPhase("listening");
    const controller = new AbortController();
    listening.current = controller;
    const mine = () => alive.current && !controller.signal.aborted;
    try {
      const recording = await listenOnce(controller.signal, setLevel);
      if (!mine()) return;
      if (!recording) return void listen();
      setPhase("understanding");
      const text = (await transcribe(recording)).trim();
      if (!mine()) return;
      if (!text) return void listen();
      setError(null);
      await answer(text);
      if (mine()) void listen();
    } catch (e) {
      if (!mine()) return;
      setError(e instanceof DOMException && e.name === "NotAllowedError" ? t("ما قدرت أفتح المايك — تأكد إنه مسموح للتطبيق.") : e instanceof Error ? e.message : String(e));
    }
  }

  /** Sends what was said and reads the answer as it comes; resolves when both are over. */
  async function answer(text: string) {
    setPhase("thinking");
    const known = new Set(session.get().messages.map((m) => m.id));
    const voice = speakAsItComes(`voice-${session.uid}`);
    let speaking = false;
    const feed = (markdown: string, final: boolean) => {
      if (!alive.current) return;
      voice.feed(markdown, final);
      if (!speaking && markdown.trim()) {
        speaking = true;
        setPhase("speaking");
      }
    };
    const off = session.live.subscribe(() => {
      const draft = session.live.get();
      if (draft) feed(textOf(draft.parts), false);
    });
    try {
      await session.send(text);
      // A message sent while another reply ran waits its turn first.
      while (alive.current && session.get().streaming) await new Promise((resolve) => window.setTimeout(resolve, 200));
    } finally {
      off();
    }
    const state = session.get();
    const reply = state.messages.findLast((m) => m.role === "assistant" && !known.has(m.id));
    feed(reply?.content ?? "", true);
    if (state.error) setError(state.error.text);
    await voice.finished;
  }

  useEffect(() => {
    alive.current = true;
    void listen();
    return () => {
      alive.current = false;
      listening.current?.abort();
      stopSpeaking();
    };
    // Starts once, when the conversation opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label = {
    listening: t("عم بسمعك… احكي"),
    understanding: t("عم بفهم شو قلت…"),
    thinking: t("عم يفكّر…"),
    speaking: t("عم يحكي…"),
  }[phase];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.22, ease: easeOutExpo }}
      className="mx-auto mb-2 flex w-full max-w-3xl items-center gap-3 rounded-2xl border px-4 py-2.5"
      style={{ borderColor: "var(--color-border)", background: "var(--color-surface)" }}
      role="status"
      aria-live="polite"
    >
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]" style={{ background: "var(--color-surface-2)", color: "var(--color-accent)" }}>
        <HeadphonesIcon className="h-4 w-4" />
        {phase === "listening" && !error && (
          <motion.span
            className="absolute inset-0 rounded-full"
            style={{ border: "2px solid var(--color-accent)" }}
            animate={{ scale: 1 + Math.min(level * 12, 0.5), opacity: 0.35 + Math.min(level * 10, 0.6) }}
            transition={{ duration: 0.08 }}
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
          {error && phase !== "speaking" ? t("وقفت المحادثة الصوتية") : label}
        </p>
        {error && (
          <p className="truncate text-xs" style={{ color: "var(--color-danger)" }} role="alert" title={error}>
            {error}
          </p>
        )}
      </div>
      {phase === "speaking" && (
        <button
          onClick={() => stopSpeaking()}
          className="rounded-md px-2 py-1 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
          style={{ color: "var(--color-ink-muted)" }}
        >
          {t("قاطعه")}
        </button>
      )}
      {/* Whatever step it stopped at, talking again starts it over. */}
      {error && phase !== "speaking" && (
        <button
          onClick={() => {
            setError(null);
            void listen();
          }}
          className="rounded-md px-2 py-1 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
          style={{ color: "var(--color-ink-muted)" }}
        >
          {t("جرّب كمان مرة")}
        </button>
      )}
      <button
        onClick={onClose}
        aria-label={t("خلّص المحادثة الصوتية")}
        title={t("خلّص المحادثة الصوتية")}
        className="rounded-md p-1.5 transition-colors hover:bg-[var(--color-surface-2)]"
        style={{ color: "var(--color-ink-muted)" }}
      >
        <XIcon className="h-4 w-4" />
      </button>
    </motion.div>
  );
}
