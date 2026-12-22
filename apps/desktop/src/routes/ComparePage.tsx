/**
 * Compare two models: the same question to both, side by side, with the answer, the price and
 * the speed. For choosing a model; nothing here is saved.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { compareModels, type CompareEvent, type CompareResult } from "../lib/api";
import { useCell } from "../lib/cached";
import { modelsCell } from "../lib/lists";
import { steady } from "../lib/steady";
import { messageDir } from "../lib/bidi";
import { easeOutExpo } from "../lib/motion";
import { Markdown } from "../components/Markdown";
import { BrandMark } from "../components/BrandMark";
import { PageTop } from "../components/PageTop";
import { ErrorText, LoadFailed } from "../components/ui";
import { intlLocale, t } from "../i18n";
import { AskBox } from "../components/AskBox";
import { ModelMenu } from "../components/ModelMenu";

type Side = { id: string; name: string; text: string; error?: string; result?: CompareResult };

/** The cheapest and the quickest of what finished, to mark them. A tie, or an unknown price
 * on either side, marks nothing: there's no winner to name. */
export function winners(sides: Pick<Side, "id" | "result">[]): { cheapest?: string; fastest?: string } {
  const done = sides.filter((s) => s.result);
  if (done.length < 2) return {};
  const [a, b] = done as { id: string; result: CompareResult }[];
  const out: { cheapest?: string; fastest?: string } = {};
  if (a.result.cost_usd > 0 && b.result.cost_usd > 0 && a.result.cost_usd !== b.result.cost_usd) {
    out.cheapest = a.result.cost_usd < b.result.cost_usd ? a.id : b.id;
  }
  if (a.result.total_ms !== b.result.total_ms) out.fastest = a.result.total_ms < b.result.total_ms ? a.id : b.id;
  return out;
}

function seconds(ms: number | null): string {
  return ms === null ? "–" : t("{0} ث", { 0: (ms / 1000).toLocaleString(intlLocale(), { maximumFractionDigits: 1 }) });
}

function price(cost: number): string {
  return cost > 0 ? `$${cost < 0.01 ? cost.toFixed(5) : cost.toFixed(3)}` : t("غير معروف");
}

export function ComparePage() {
  const modelsList = useCell(modelsCell);
  const models = useMemo(() => modelsList.data?.filter((m) => m.verify_ok !== false) ?? [], [modelsList.data]);
  const [first, setLeft] = useState<string | null>(null);
  const [second, setRight] = useState<string | null>(null);
  // The first two until the user picks others.
  const left = first ?? models[0]?.id ?? "";
  const right = second ?? models[1]?.id ?? "";
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState("");
  const [sides, setSides] = useState<Side[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => () => stop.current?.abort(), []);

  function onEvent(event: CompareEvent) {
    if (event.type === "start") setSides(event.seats.map((s) => ({ ...s, text: "" })));
    else if (event.type === "delta") setSides((all) => all.map((s) => (s.id === event.seat ? { ...s, text: s.text + event.text } : s)));
    else if (event.type === "error") setSides((all) => all.map((s) => (s.id === event.seat ? { ...s, error: event.message } : s)));
    else if (event.type === "finished") setSides((all) => all.map((s) => (s.id === event.seat ? { ...s, result: event } : s)));
  }

  async function ask() {
    const text = question.trim();
    if (!text || !left || !right || left === right || running) return;
    const controller = new AbortController();
    stop.current = controller;
    setAsked(text);
    setSides([]);
    setError(null);
    setRunning(true);
    const events = steady<CompareEvent>((list) => list.forEach(onEvent));
    try {
      await compareModels(text, [left, right], events.push, controller.signal);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setError(e instanceof Error ? e.message : String(e));
    } finally {
      events.flush();
      setRunning(false);
    }
  }

  const muted = { color: "var(--color-ink-muted)" };
  const marks = winners(sides);
  return (
    <div className="home">
      <PageTop title={t("المقارنة.")} line={t("سؤال واحد، وجوابين جنب بعض")} person="models" writing={Boolean(question)} />

      {modelsList.error && !modelsList.data && (
        <div className="page-panel mb-3 p-4">
          <LoadFailed text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />
        </div>
      )}

      <div className="relative z-[1] flex flex-col gap-2">
        <AskBox
          value={question}
          onChange={setQuestion}
          label={t("السؤال")}
          placeholder={t("اكتب سؤال من شغلك…")}
          onSend={() => void ask()}
          sendLabel={t("قارن")}
          canSend={Boolean(left) && left !== right}
          running={running}
          onStop={() => stop.current?.abort()}
          stopLabel={t("وقّف")}
          tools={
            <>
              <ModelMenu models={models} value={left} onChange={setLeft} label={t("النموذج الأول")} disabled={running} />
              <span className="shrink-0 px-1 text-xs" style={muted}>
                {t("مقابل")}
              </span>
              <ModelMenu models={models} value={right} onChange={setRight} label={t("النموذج التاني")} disabled={running} />
            </>
          }
        />
        <p className="px-1 text-[13px]" style={left === right && models.length ? { color: "var(--color-danger)" } : muted}>
          {left === right && models.length ? t("اختار نموذجين مختلفين.") : t("كل نموذج بيتحسب عليه. ما بينحفظ شي من هون.")}
        </p>
      </div>

      <ErrorText message={error} />

      {asked && (
        <p className="mt-7 text-[19px] font-bold leading-snug" dir={messageDir(asked)}>
          {asked}
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {sides.map((side) => (
          <motion.article key={side.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: easeOutExpo }} className="page-panel flex min-w-0 flex-col gap-3 p-5">
            <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
              <BrandMark provider={models.find((m) => m.id === side.id)?.provider ?? ""} className="h-[18px] w-[18px] shrink-0" />
              <bdi className="truncate">{side.name}</bdi>
            </h2>
            {side.error && (
              <p className="text-xs" style={{ color: "var(--color-danger)" }} role="alert">
                {side.error}
              </p>
            )}
            <div className="flex-1 text-sm" dir={messageDir(side.text)}>
              {side.text ? (
                <Markdown text={side.text} />
              ) : (
                !side.error && (
                  <motion.span style={muted} animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 1.2, repeat: Infinity }}>
                    {t("عم يفكّر…")}
                  </motion.span>
                )
              )}
            </div>
            {side.result && (
              <dl className="grid grid-cols-3 gap-2 border-t pt-3 text-xs" style={{ borderColor: "var(--color-border)" }}>
                <div>
                  <dt style={muted}>{t("السعر")}</dt>
                  <dd className="num font-semibold" style={marks.cheapest === side.id ? { color: "var(--color-accent)" } : undefined}>
                    {price(side.result.cost_usd)}
                    {marks.cheapest === side.id && ` · ${t("الأرخص")}`}
                  </dd>
                </div>
                <div>
                  <dt style={muted}>{t("الوقت الكلي")}</dt>
                  <dd className="num font-semibold" style={marks.fastest === side.id ? { color: "var(--color-accent)" } : undefined}>
                    {seconds(side.result.total_ms)}
                    {marks.fastest === side.id && ` · ${t("الأسرع")}`}
                  </dd>
                </div>
                <div>
                  <dt style={muted}>{t("أول كلمة")}</dt>
                  <dd className="num font-semibold">{seconds(side.result.first_ms)}</dd>
                </div>
              </dl>
            )}
          </motion.article>
        ))}
      </div>
    </div>
  );
}
