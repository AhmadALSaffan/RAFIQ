/**
 * The council: one hard question, two or three models. Each answers alone, each then critiques
 * the others under neutral names, and one of them writes the decision, with the disagreements
 * left in view. It ends as an ordinary chat that can be carried on.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { askCouncil, type CouncilEvent, type CouncilStage } from "../lib/api";
import type { LlmModel } from "../lib/types";
import { useCell } from "../lib/cached";
import { modelsCell } from "../lib/lists";
import { steady } from "../lib/steady";
import { useCurrentWorkspaceId } from "../lib/workspace";
import { messageDir } from "../lib/bidi";
import { easeOutExpo } from "../lib/motion";
import { Markdown } from "../components/Markdown";
import { BrandMark } from "../components/BrandMark";
import { ErrorText, LoadFailed } from "../components/ui";
import { CheckIcon, PlusIcon } from "../components/Icons";
import { PageTop } from "../components/PageTop";
import { t } from "../i18n";
import { AskBox } from "../components/AskBox";

const PICKED = "rafiq-council-models";
const MAX_SEATS = 3;

type SeatState = { id: string; name: string; answer: string; critique: string; error?: string };

/** The two or three models used last time, or the first that work. */
export function firstSeats(models: Pick<LlmModel, "id">[], saved: string[]): string[] {
  const known = saved.filter((id) => models.some((m) => m.id === id)).slice(0, MAX_SEATS);
  return known.length >= 2 ? known : models.slice(0, MAX_SEATS).map((m) => m.id);
}

function savedSeats(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(PICKED) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function CouncilPage() {
  const navigate = useNavigate();
  const workspaceId = useCurrentWorkspaceId();
  const modelsList = useCell(modelsCell);
  const models = useMemo(() => modelsList.data?.filter((m) => m.verify_ok !== false) ?? null, [modelsList.data]);
  const [chosen, setPicked] = useState<string[] | null>(null);
  // Last time's seats until the user changes them.
  const picked = useMemo(() => chosen ?? firstSeats(models ?? [], savedSeats()), [chosen, models]);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState("");
  const [stage, setStage] = useState<CouncilStage | null>(null);
  const [seats, setSeats] = useState<SeatState[]>([]);
  const [verdict, setVerdict] = useState("");
  const [chairId, setChairId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => () => stop.current?.abort(), []);

  const chairName = useMemo(() => seats.find((s) => s.id === chairId)?.name, [seats, chairId]);

  function toggle(id: string) {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < MAX_SEATS ? [...picked, id] : picked;
    setPicked(next);
    try {
      localStorage.setItem(PICKED, JSON.stringify(next));
    } catch {
      // a convenience only
    }
  }

  function onEvent(event: CouncilEvent) {
    if (event.type === "start") setSeats(event.seats.map((s) => ({ ...s, answer: "", critique: "" })));
    else if (event.type === "stage") setStage(event.stage);
    else if (event.type === "chair") {
      setChairId(event.seat);
      setVerdict("");
    } else if (event.type === "delta") {
      if (event.stage === "verdict") setVerdict((v) => v + event.text);
      else setSeats((all) => all.map((s) => (s.id === event.seat ? { ...s, [event.stage]: s[event.stage as "answer" | "critique"] + event.text } : s)));
    } else if (event.type === "error") {
      setSeats((all) => all.map((s) => (s.id === event.seat ? { ...s, error: event.message } : s)));
    } else if (event.type === "failed") setError(t("ولا نموذج قدر يجاوب — شوف الخطأ تحت كل واحد."));
    else if (event.type === "done") setChatId(event.chat_id);
  }

  async function ask() {
    const text = question.trim();
    if (!text || picked.length < 2 || running) return;
    const controller = new AbortController();
    stop.current = controller;
    setAsked(text);
    setQuestion("");
    setSeats([]);
    setVerdict("");
    setChatId(null);
    setChairId(null);
    setError(null);
    setStage(null);
    setRunning(true);
    const events = steady<CouncilEvent>((list) => list.forEach(onEvent));
    try {
      await askCouncil(text, picked, workspaceId, events.push, controller.signal);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setError(e instanceof Error ? e.message : String(e));
    } finally {
      events.flush();
      setRunning(false);
      setStage(null);
    }
  }

  const muted = { color: "var(--color-ink-muted)" };
  const STAGES: [CouncilStage, string][] = [
    ["answer", t("كل واحد بيجاوب لحاله")],
    ["critique", t("بينتقدوا بعض")],
    ["verdict", t("القرار")],
  ];

  if (!models && modelsList.error) {
    return (
      <div className="home home-slim">
        <PageTop title={t("المجلس.")} line={t("كل واحد برأيه، وقرار واحد")} person="thinking" />
        <div className="page-panel p-4">
          <LoadFailed text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />
        </div>
      </div>
    );
  }

  if (models && models.length < 2) {
    return (
      <div className="home home-slim">
        <PageTop title={t("المجلس.")} line={t("بده موديلين على الأقل")} person="thinking" />
        <div className="page-panel flex flex-wrap items-center gap-4 p-5">
          <p className="min-w-60 flex-1 text-[15px] leading-relaxed">{t("ضيف نموذج تاني من صفحة النماذج، ويفضل من شركة مختلفة: الاختلاف هو الفايدة.")}</p>
          <button type="button" className="tap tap-text tap-go" onClick={() => navigate("/models")}>
            <PlusIcon className="h-4 w-4" />
            {t("موديل جديد")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="home">
      <PageTop title={t("المجلس.")} line={running ? (STAGES.find(([id]) => id === stage)?.[1] ?? t("عم يفكّروا…")) : t("كل واحد برأيه، وقرار واحد")} person="thinking" writing={Boolean(question)} cheer={chatId ? 1 : 0} />

      <div className="relative z-[1] flex flex-col gap-2">
        <AskBox
          value={question}
          onChange={setQuestion}
          label={t("سؤالك للمجلس")}
          placeholder={t("مثلاً: أبني التطبيق بـ React Native ولا Flutter؟")}
          onSend={() => void ask()}
          sendLabel={t("اسأل المجلس")}
          canSend={picked.length >= 2}
          running={running}
          onStop={() => stop.current?.abort()}
          stopLabel={t("وقّف")}
          tools={
            <div className="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label={t("اختار النماذج")}>
              {(models ?? []).map((m) => {
                const on = picked.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggle(m.id)}
                    aria-pressed={on}
                    disabled={running || (!on && picked.length >= MAX_SEATS)}
                    className="tap tap-m tap-text"
                  >
                    <BrandMark provider={m.provider} className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      <bdi>{m.name}</bdi>
                    </span>
                    {on && <CheckIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-accent)" }} />}
                  </button>
                );
              })}
              <span className="px-1 text-xs" style={muted}>
                {t("اختار 2 أو 3")}
              </span>
            </div>
          }
        />
        <p className="px-1 text-[13px]" style={muted}>
          {t("كل واحد بيجاوب لحاله، بينتقدوا بعض، وبيطلع قرار واحد. بيكلّف أكتر من محادثة عادية.")}
        </p>
      </div>

      <ErrorText message={error} />

      {asked && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: easeOutExpo }} className="mt-7 flex flex-col gap-3">
          <p className="text-[19px] font-bold leading-snug" dir={messageDir(asked)}>
            {asked}
          </p>

          <AnimatePresence>
            {verdict && (
              <motion.section
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: easeOutExpo }}
                className="page-panel p-5"
                style={{ borderColor: "var(--color-accent)" }}
              >
                <h2 className="mb-2 text-sm font-bold" style={{ color: "var(--color-accent)" }}>
                  {chairName ? t("القرار · كتبه {0}", { 0: chairName }) : t("القرار")}
                </h2>
                <div dir={messageDir(verdict)}>
                  <Markdown text={verdict} />
                </div>
                {chatId && (
                  <div className="mt-3">
                    <button type="button" className="tap tap-text tap-go" onClick={() => navigate(`/chat/${chatId}`)}>
                      {t("كمّل بمحادثة")}
                    </button>
                  </div>
                )}
              </motion.section>
            )}
          </AnimatePresence>

          <div className={`grid grid-cols-1 gap-3 ${seats.length > 2 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
            {seats.map((seat) => (
              <article key={seat.id} className="page-panel flex min-w-0 flex-col gap-3 p-5">
                <h3 className="flex items-center gap-2.5 text-[15px] font-semibold">
                  <BrandMark provider={models?.find((m) => m.id === seat.id)?.provider ?? ""} className="h-[18px] w-[18px] shrink-0" />
                  <bdi className="truncate">{seat.name}</bdi>
                </h3>
                {seat.error && (
                  <p className="text-xs" style={{ color: "var(--color-danger)" }} role="alert">
                    {seat.error}
                  </p>
                )}
                <div className="text-sm" dir={messageDir(seat.answer)}>
                  {seat.answer ? (
                    <Markdown text={seat.answer} />
                  ) : (
                    !seat.error && (
                      <motion.span style={muted} animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 1.2, repeat: Infinity }}>
                        {t("عم يفكّر…")}
                      </motion.span>
                    )
                  )}
                </div>
                {seat.critique && (
                  <div className="border-t pt-3 text-sm" style={{ borderColor: "var(--color-border)" }} dir={messageDir(seat.critique)}>
                    <p className="mb-1 text-xs font-semibold" style={muted}>
                      {t("نقده للباقي")}
                    </p>
                    <Markdown text={seat.critique} />
                  </div>
                )}
              </article>
            ))}
          </div>
        </motion.div>
      )}
    </div>
  );
}
