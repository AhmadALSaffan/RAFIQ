/**
 * Testing an agent's knowledge (inside its Knowledge section): Rafiq writes questions from
 * the agent's own files, searches for each one, and says how often the right passage came
 * back, with and without the smarter order. The questions are kept, so a test after a change
 * is about the same ones (agent core/search_quality.py).
 */

import { useCallback, useEffect, useState } from "react";
import type { KnowledgeBase, KnowledgePlace, KnowledgeTestOverview, KnowledgeVariant, LlmModel, Provider } from "../../lib/types";
import { getKnowledgeTest, getSettings, providerLabel, startKnowledgeTest, stopKnowledgeTest, updateSettings } from "../../lib/api";
import { usd } from "../../lib/price";
import { AlertIcon, ChevronDownIcon, SpinnerIcon } from "../../components/Icons";
import { Button } from "../../components/ui";
import { intlLocale, t } from "../../i18n";

const num = (v: number) => v.toLocaleString(intlLocale());

export function KnowledgeTest({ agent, base, onSettings }: { agent: LlmModel; base: KnowledgeBase; onSettings: () => void }) {
  const [test, setTest] = useState<KnowledgeTestOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(20);
  const [fresh, setFresh] = useState(false);
  const [rerank, setRerank] = useState(true);
  const [starting, setStarting] = useState(false);

  const load = useCallback(() => {
    getKnowledgeTest(agent.id)
      .then(setTest)
      .catch((e: Error) => setError(e.message));
  }, [agent.id]);
  // The passages, and with them the questions still good, change when a folder does.
  const chunks = base.sources.reduce((sum, s) => sum + s.chunks, 0);
  useEffect(load, [load, chunks]);
  const running = test?.running ?? null;
  const active = running !== null;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(load, 1200);
    return () => window.clearInterval(timer);
  }, [active, load]);

  async function run(action: () => Promise<KnowledgeTestOverview>) {
    setStarting(true);
    setError(null);
    try {
      setTest(await action());
      setFresh(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  async function turnOnOrder() {
    try {
      await updateSettings({ ...(await getSettings()), rag_rerank: "self", rag_rerank_agent_id: null });
      onSettings();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!test) return error ? <Problem text={error} /> : null;
  const writes = fresh || test.ready === 0;
  const asked = writes ? count : test.ready;
  const problem = error ?? (!active && test.error ? (test.error === "nothing to ask" ? t("ما لقى بملفاتك نص كافي ليعمل منه أسئلة.") : test.error) : null);
  return (
    <section className="flex flex-col gap-2 border-t pt-2.5 text-xs" style={{ borderColor: "var(--color-border)" }} aria-label={t("اختبر معرفته")}>
      <div>
        <h4 className="text-[13px] font-semibold">{t("اختبر معرفته")}</h4>
        <p className="mt-0.5 leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          {t("رفيق بيعمل أسئلة من ملفاتك، وبيشوف بكم سؤال البحث لقى المقطع الصح.")}
        </p>
      </div>
      {running ? (
        <Running running={running} onStop={() => void run(() => stopKnowledgeTest(agent.id))} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button className="px-3 py-1 text-xs" disabled={starting || chunks === 0} onClick={() => void run(() => startKnowledgeTest(agent.id, { count, fresh: writes, rerank }))}>
              {starting && <SpinnerIcon className="h-3.5 w-3.5" />}
              {test.last ? t("اختبره من جديد") : t("ابدأ الاختبار")}
            </Button>
            {writes ? (
              <label className="flex items-center gap-1.5" style={{ color: "var(--color-ink-muted)" }}>
                {t("عدد الأسئلة")}
                <select value={count} onChange={(e) => setCount(Number(e.currentTarget.value))} className="input h-8 w-20 py-0 text-xs">
                  {test.counts.map((c) => (
                    <option key={c} value={c}>
                      {num(c)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span style={{ color: "var(--color-ink-muted)" }}>{t("على نفس الأسئلة ({0})، لتقارن قبل وبعد", { 0: num(test.ready) })}</span>
            )}
            {test.ready > 0 && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.currentTarget.checked)} />
                {t("أسئلة جديدة")}
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={rerank} onChange={(e) => setRerank(e.currentTarget.checked)} />
              {t("جرّب معه الترتيب الأذكى")}
            </label>
          </div>
          <Cost test={test} asked={asked} writes={writes} rerank={rerank} agent={agent} base={base} />
        </>
      )}
      {problem && <Problem text={problem} />}
      {test.last && <Result test={test} base={base} onTurnOn={() => void turnOnOrder()} />}
    </section>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <p className="text-xs" style={{ color: "var(--color-danger)" }} role="alert">
      {text}
    </p>
  );
}

function Running({ running, onStop }: { running: NonNullable<KnowledgeTestOverview["running"]>; onStop: () => void }) {
  // Writing the questions is about a third of the wait, searching them the rest.
  const part = running.total ? running.done / running.total : 0;
  const share = running.step === "questions" ? part * 0.35 : 0.35 + part * 0.65;
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p role="status">
          {running.step === "questions" ? t("عم يكتب الأسئلة من ملفاتك…") : t("عم يدوّر على الأجوبة: {0} من {1}", { 0: num(running.done), 1: num(running.total) })}
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ background: "var(--color-surface-2)" }}>
          <div className="h-full origin-left rounded-full transition-transform duration-500 rtl:origin-right" style={{ background: "var(--color-accent)", transform: `scaleX(${Math.max(0.03, share)})` }} />
        </div>
      </div>
      <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={onStop}>
        {t("وقّفه")}
      </Button>
    </div>
  );
}

/** What pressing the button spends, and where the passages go. */
function Cost({ test, asked, writes, rerank, agent, base }: { test: KnowledgeTestOverview; asked: number; writes: boolean; rerank: boolean; agent: LlmModel; base: KnowledgeBase }) {
  const guess = test.estimate;
  const parts = [writes ? guess.writing[String(asked)] : 0, rerank ? guess.reading[String(asked)] : 0];
  const total = parts.some((p) => p == null) ? null : parts.reduce<number>((sum, p) => sum + (p ?? 0), 0);
  const uses = writes || rerank;
  const reader = base.rerank.provider ?? agent.provider;
  const readerLocal = base.rerank.provider ? base.rerank.local : base.chat_local;
  const goes = [...new Set([...(writes && !base.chat_local ? [agent.provider] : []), ...(rerank && !readerLocal ? [reader] : [])])];
  return (
    <p className="leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
      {!uses
        ? t("بلا أي كلفة من موديلك: بحث بس.")
        : total == null
          ? t("بيستعمل موديلك، وسعره مش معروف عندي.")
          : total > 0
            ? t("الكلفة التقريبية: {0}.", { 0: total < 0.01 ? t("أقل من {0}", { 0: usd(0.01) }) : usd(total) })
            : t("بلا كلفة إضافية: موديلك محلي أو ضمن اشتراكك.")}
      {goes.length > 0 && ` ${t("مقاطع من ملفاتك بتنبعت لـ {0}.", { 0: goes.map((p) => providerLabel(p as Provider)).join(t("، ")) })}`}
    </p>
  );
}

function wayName(key: KnowledgeVariant["key"]): string {
  return key === "words" ? t("بالكلمات بس") : key === "meaning" ? t("بالكلمات والمعنى") : t("مع الترتيب الأذكى");
}

function Result({ test, base, onTurnOn }: { test: KnowledgeTestOverview; base: KnowledgeBase; onTurnOn: () => void }) {
  const result = test.last!.result!;
  const now = result.variants.find((v) => v.key === result.in_use) ?? result.variants[0];
  const earlier = test.before?.result;
  const was = earlier?.variants.find((v) => v.key === earlier.in_use);
  const ordered = result.variants.find((v) => v.key === "rerank");
  const plain = result.variants.filter((v) => v.key !== "rerank").at(-1);
  // The same number found: better only when the right passage clearly came nearer the top.
  const better = ordered && plain ? ordered.found > plain.found || (ordered.found === plain.found && ordered.mrr - plain.mrr > 0.02) : false;
  const off = base.rerank.mode === "off";
  return (
    <div className="flex flex-col gap-2.5 rounded-lg p-3" style={{ background: "var(--color-surface-2)" }}>
      <p className="text-sm font-semibold">
        {t("لقى المقطع الصح بـ {0} من {1} سؤال", { 0: num(now.found), 1: num(result.questions) })}{" "}
        <span className="num ms-1.5 font-normal" style={{ color: "var(--color-ink-muted)" }}>
          {(now.found / result.questions).toLocaleString(intlLocale(), { style: "percent", maximumFractionDigits: 0 })}
        </span>
        {was && was.found !== now.found && (
          <span className="ms-1.5 text-xs font-normal" style={{ color: now.found > was.found ? "var(--color-success)" : "var(--color-danger)" }}>
            {t("(المرة الماضية {0})", { 0: num(was.found) })}
          </span>
        )}
      </p>
      <ul className="flex flex-col gap-2">
        {result.variants.map((v) => (
          <li key={v.key}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className={v.key === now.key ? "font-semibold" : ""}>
                {/* The space matters: without it the last Arabic letter joins the next word. */}
                {wayName(v.key)}{" "}
                {v.key === now.key && (
                  <span className="ms-1.5 font-normal" style={{ color: "var(--color-ink-muted)" }}>
                    {t("هيك بيدوّر هلق")}
                  </span>
                )}
              </span>
              <span style={{ color: "var(--color-ink-muted)" }}>
                {t("لقى {0} · كان أول نتيجة {1} · {2} ث", { 0: num(v.found), 1: num(v.first), 2: (v.ms / 1000).toLocaleString(intlLocale(), { maximumFractionDigits: v.ms < 1000 ? 2 : 1 }) })}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: "var(--color-border)" }}>
              <div
                className="h-full origin-left rounded-full rtl:origin-right"
                style={{ background: v.key === now.key ? "var(--color-accent)" : "var(--color-ink-muted)", transform: `scaleX(${v.found / result.questions})` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {result.rerank_failed > 0 && (
        <p className="flex items-start gap-1.5" style={{ color: "var(--color-pending)" }}>
          <AlertIcon className="mt-0.5 h-3 w-3 shrink-0" />
          {ordered
            ? t("الموديل ما قدر يرتّب بـ {0} سؤال، فضل ترتيب البحث العادي فيهم.", { 0: num(result.rerank_failed) })
            : t("{0} ما قدر يرتّب النتائج (بطيء، أو ما رد بترتيب)، فما في رقم للترتيب الأذكى.", { 0: result.reader ?? "" })}
        </p>
      )}
      {ordered && off && (
        <div className="flex flex-wrap items-center gap-2">
          <span style={{ color: "var(--color-ink-muted)" }}>
            {better ? t("الترتيب الأذكى أحسن على ملفاتك. بيضيف طلب للموديل مع كل بحث.") : t("الترتيب الأذكى ما فرق على ملفاتك، فتركه مطفي أوفر.")}
          </span>
          {better && (
            <Button className="px-2.5 py-1 text-xs" onClick={onTurnOn}>
              {t("شغّله")}
            </Button>
          )}
        </div>
      )}
      <Misses result={result} />
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
        {new Date(test.last!.created * 1000).toLocaleString(intlLocale(), { dateStyle: "medium", timeStyle: "short" })}
        {" · "}
        {t("المقطع الصح هو اللي انعمل منه السؤال، ولازم يطلع بأول {0} نتائج.", { 0: num(result.k) })}
        {result.cost_usd > 0 && ` ${t("كلّف {0}.", { 0: usd(result.cost_usd) })}`}
      </p>
    </div>
  );
}

function Misses({ result }: { result: NonNullable<NonNullable<KnowledgeTestOverview["last"]>["result"]> }) {
  const [open, setOpen] = useState(false);
  if (result.misses.length === 0) return null;
  return (
    <div>
      <button type="button" className="inline-flex items-center gap-1 font-medium" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronDownIcon className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        {t("وين غلط ({0})", { 0: num(result.misses.length) })}
      </button>
      {open && (
        <ul className="mt-2 flex max-h-80 flex-col gap-2.5 overflow-y-auto">
          {result.misses.map((miss, i) => (
            <li key={i} className="flex flex-col gap-1">
              <p className="font-medium" dir="auto">
                {miss.question}
              </p>
              <PlaceLine label={t("الصح")} place={miss.right} />
              {miss.got ? <PlaceLine label={t("طلع بداله")} place={miss.got} /> : <p style={{ color: "var(--color-ink-muted)" }}>{t("ما طلع ولا نتيجة.")}</p>}
              {miss.found_by.length > 0 && <p style={{ color: "var(--color-success)" }}>{t("لقاه لما دوّر {0}.", { 0: miss.found_by.map(wayName).join(t("، ")) })}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlaceLine({ label, place }: { label: string; place: KnowledgePlace }) {
  return (
    <details>
      <summary className="cursor-pointer" style={{ color: "var(--color-ink-muted)" }}>
        {label}: <bdi>{place.rel_path}</bdi>
        {place.heading && (
          <>
            {" › "}
            <bdi>{place.heading}</bdi>
          </>
        )}
        {place.page != null && ` · ${t("صفحة {0}", { 0: num(place.page) })}`}
      </summary>
      <p className="mt-1 whitespace-pre-wrap rounded-md p-2 leading-relaxed" dir="auto" style={{ background: "var(--color-surface)" }}>
        {place.text}
      </p>
    </details>
  );
}
