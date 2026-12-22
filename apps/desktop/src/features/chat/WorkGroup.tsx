/**
 * The line over an answer: what the model is doing now and for how long, and once it's done,
 * how long it took. Under it, while it works, the last few lines of its thinking and steps;
 * pressed, all of them, each step with what it was given and what came back.
 */

import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FoldThoughts, thoughtSteps } from "../../components/agent/thoughts";
import { AlertIcon, CheckIcon, ChevronDownIcon, PencilIcon, RefreshIcon, ShieldIcon, StopIcon } from "../../components/Icons";
import { ShimmerText } from "../../components/LiveText";
import { StepDetails } from "../../components/steps";
import { permissionLabelOf } from "../../lib/permissions";
import { toolLabel } from "../../lib/tools";
import { t } from "../../i18n";
import type { ToolPart, WorkStep } from "./work";
import { plainThought, thoughtTail } from "./work";
import { THINKING, type Status } from "./WorkStatus";

/** One line of words changing in place (`.swap` in family.css). */
function Swap({ text, live }: { text: string; live: boolean }) {
  const [shown, setShown] = useState<{ now: string; before: string | null }>({ now: text, before: null });
  if (shown.now !== text) setShown({ now: text, before: shown.now });
  return (
    <span className="swap">
      {shown.before !== null && (
        <span key={`${shown.before}-out`} className="out" aria-hidden onAnimationEnd={() => setShown((s) => ({ ...s, before: null }))}>
          <bdi>{shown.before}</bdi>
        </span>
      )}
      <span key={text} className="in">
        {live ? <ShimmerText>{text}</ShimmerText> : <bdi>{text}</bdi>}
      </span>
    </span>
  );
}

function useSeconds(since: number): number {
  const count = () => Math.max(0, Math.floor((Date.now() - since) / 1000));
  const [seconds, setSeconds] = useState(count);
  useEffect(() => {
    const id = window.setInterval(() => setSeconds(count()), 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [since]);
  return seconds;
}

export const spanOf = (seconds: number) => (seconds < 60 ? t("{0} ث", { 0: Math.max(1, Math.round(seconds)) }) : t("{0} د {1} ث", { 0: Math.floor(seconds / 60), 1: Math.round(seconds % 60) }));

function stepsText(n: number): string {
  if (n === 1) return t("خطوة وحدة");
  if (n === 2) return t("خطوتين");
  return n <= 10 ? t("{0} خطوات", { 0: n }) : t("{0} خطوة", { 0: n });
}

function LiveLine({ status, since, retrying, offline }: { status: Status; since: number; retrying?: number; offline?: boolean }) {
  const seconds = useSeconds(since);
  const trouble = offline ? t("انقطع الاتصال، عم أرجّعه…") : retrying ? t("المزوّد عم يتعثّر، محاولة {0}…", { 0: retrying }) : null;
  const text = trouble ?? status.text ?? THINKING[Math.floor(seconds / 5) % THINKING.length];
  // The orb is somewhere else: a mark keeps its place on the line.
  const Away = trouble ? RefreshIcon : status.kind === "permission" ? ShieldIcon : status.kind === "writing" || status.file ? PencilIcon : null;
  return (
    <>
      {/* What a screen reader hears: the kind of work, not every turn of phrase. */}
      <span className="sr-only" role="status">
        {trouble ?? status.text ?? THINKING[0]}
      </span>
      <span className="work-slot" data-orb="status" aria-hidden style={trouble ? { color: "var(--color-pending)" } : undefined}>
        {Away && <Away className="appear" />}
      </span>
      <Swap text={text} live />
      {seconds > 0 && <span className="num shrink-0 text-[12.5px] opacity-75">{spanOf(seconds)}</span>}
    </>
  );
}

function DoneLine({ steps, thought, last, seconds, stopped }: { steps: WorkStep[]; thought: string; last: boolean; seconds?: number; stopped?: boolean }) {
  const failed = steps.filter((s) => s.kind === "tool" && s.ok !== true).length;
  const timed = last && seconds !== undefined;
  const words = [
    ...(timed ? [stopped ? t("وقّفته بعد {0}", { 0: spanOf(seconds) }) : t("خلص بـ {0}", { 0: spanOf(seconds) })] : []),
    ...(steps.length ? [stepsText(steps.length)] : thought && !timed ? [t("تفكيره")] : []),
  ].join(" · ");
  return (
    <>
      <span className="work-slot" aria-hidden style={{ color: (stopped && timed) || failed ? undefined : "var(--color-success)" }}>
        {stopped && timed ? <StopIcon /> : <CheckIcon />}
      </span>
      <span className="min-w-0 truncate">{words}</span>
      {failed > 0 && (
        <span className="shrink-0" style={{ color: "var(--color-danger)" }}>
          {t("{0} ما نجح", { 0: failed })}
        </span>
      )}
    </>
  );
}

/** What a step was about, in a few characters: the file, the command, what it looked for. */
function aboutOf(part: ToolPart): string {
  const args = part.args ?? {};
  const value = part.file?.path ?? args.path ?? args.command ?? args.query ?? args.url ?? args.key ?? args.title ?? args.name ?? args.script;
  if (typeof value !== "string") return "";
  const line = value.trim().split("\n")[0];
  return typeof args.path === "string" || part.file ? line.replace(/\\/g, "/").split("/").pop() || line : line;
}

const Step = memo(function Step({ part, live }: { part: WorkStep; live: boolean }) {
  const [open, setOpen] = useState(false);
  if (part.kind === "permission") {
    const denied = part.resolution === "denied";
    return (
      <li className="appear flex items-start gap-2">
        <ShieldIcon className="mt-1 h-3.5 w-3.5 shrink-0" style={{ color: denied ? "var(--color-danger)" : "var(--color-success)" }} />
        <span className="min-w-0">
          {denied ? t("رفضت") : t("المراجع سمحله بدون ما يسألك")}
          {" · "}
          {toolLabel(part.call.tool) || permissionLabelOf(part.call.tool)}
          {!denied && part.call.review ? ` · ${part.call.review}` : ""}
        </span>
      </li>
    );
  }
  const about = aboutOf(part);
  const running = part.ok === undefined && live;
  return (
    <li className="appear">
      <button type="button" className="flex max-w-full items-center gap-2 text-start hover:text-[var(--color-ink)]" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {part.ok ? (
          <CheckIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-success)" }} />
        ) : running ? (
          <span className="loop-fade mx-1 h-1.5 w-1.5 shrink-0 rounded-[2px]" style={{ background: "var(--color-accent)" }} />
        ) : (
          <AlertIcon className="h-3.5 w-3.5 shrink-0" style={{ color: part.ok === false ? "var(--color-danger)" : "var(--color-pending)" }} />
        )}
        <span className="shrink-0" style={{ color: "var(--color-ink)" }}>
          {toolLabel(part.tool)}
        </span>
        {about && (
          <span className="min-w-0 truncate">
            <bdi>{about}</bdi>
          </span>
        )}
        {part.ok === false && <span className="sr-only">{t("ما نجح")}</span>}
        <ChevronDownIcon className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <StepDetails args={part.args} result={part.ok === undefined ? undefined : { ok: part.ok, output: part.output ?? "" }} />}
    </li>
  );
});

const Thoughts = memo(function Thoughts({ text }: { text: string }) {
  const paras = useMemo(() => thoughtSteps(text).map(plainThought), [text]);
  return paras.map((p, i) => (
    <li key={i} className="whitespace-pre-line break-words" dir="auto">
      {p}
    </li>
  ));
});

/** An empty line on its way out. */
function Leaving() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(false));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div className="slide transition-[margin] duration-300" data-open={open} style={{ marginBottom: open ? 0 : -12 }} aria-hidden>
      <div>
        <div className="work-line" />
      </div>
    </div>
  );
}

export interface LiveWork {
  status: Status;
  since: number;
  retrying?: number;
  offline?: boolean;
  /** What it's thinking right now, since its last step. */
  thinking: string;
}

function WorkGroupView({ steps, thought, last, live, seconds, stopped }: { steps: WorkStep[]; thought: string; last: boolean; live?: LiveWork; seconds?: number; stopped?: boolean }) {
  const folded = useContext(FoldThoughts);
  const [open, setOpen] = useState(false);
  const recent = live ? steps.filter((s) => s.kind !== "tool" || s.ok !== undefined).slice(-3) : [];
  const thinking = live?.status.kind === "thinking" ? thoughtTail(live.thinking) : "";
  // While it works: a small window on it. It closes as soon as there's something better to
  // look at (the answer, a file, a question), so finishing doesn't make the page jump.
  const peek = Boolean(live) && !folded && (live!.status.kind === "thinking" || (live!.status.kind === "tool" && !live!.status.file)) && (recent.length > 0 || Boolean(thinking));
  // What closed keeps its words until it's shut; what was never opened is never drawn.
  const kept = useRef({ recent, thinking });
  if (peek) kept.current = { recent, thinking };
  const [seen, setSeen] = useState(false);
  if ((open || peek) && !seen) setSeen(true);
  const [full, setFull] = useState(false);
  if (open && !full) setFull(true);

  const something = steps.length > 0 || Boolean(thought.trim());
  const wasLive = useRef(Boolean(live));
  if (!live && !something && !(last && seconds !== undefined))
    // It was the line at the top while the first words came; a later one took over. It
    // closes instead of vanishing, so the words don't jump (12px: the gap under it).
    return wasLive.current ? <Leaving /> : null;
  const line = live ? (
    <LiveLine status={live.status} since={live.since} retrying={live.retrying} offline={live.offline} />
  ) : (
    <DoneLine steps={steps} thought={thought} last={last} seconds={seconds} stopped={stopped} />
  );
  return (
    <div className="min-w-0">
      {something ? (
        <button type="button" className="work-line" onClick={() => setOpen((v) => !v)} aria-expanded={open} title={open ? t("خبّي الخطوات") : t("شوف الخطوات")}>
          {line}
          <ChevronDownIcon className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
        </button>
      ) : (
        <div className="work-line">{line}</div>
      )}
      <div className="slide" data-open={open || peek}>
        <div>
          {seen &&
            (open || (full && !peek) ? (
              <ul className="work-rows max-h-[22rem] overflow-y-auto overscroll-contain pt-1.5">
                {thought.trim() && <Thoughts text={thought} />}
                {steps.map((s) => (
                  <Step key={s.id} part={s} live={Boolean(live)} />
                ))}
              </ul>
            ) : (
              live && (
                <ul className="work-rows work-window pt-1.5" aria-hidden inert>
                  {kept.current.recent.map((s) => (
                    <Step key={s.id} part={s} live />
                  ))}
                  {kept.current.thinking && (
                    <li className="whitespace-pre-line break-words" dir="auto">
                      {kept.current.thinking}
                    </li>
                  )}
                </ul>
              )
            ))}
        </div>
      </div>
    </div>
  );
}

/** Drawn again only when its own steps or state change, not with every word of the answer. */
export const WorkGroup = memo(WorkGroupView, (a, b) => {
  if (a.steps.length !== b.steps.length || a.steps.some((s, i) => s !== b.steps[i])) return false;
  if (a.thought !== b.thought || a.last !== b.last || a.seconds !== b.seconds || a.stopped !== b.stopped) return false;
  if (!a.live || !b.live) return a.live === b.live;
  const [x, y] = [a.live, b.live];
  return x.status.kind === y.status.kind && x.status.text === y.status.text && x.status.file === y.status.file && x.since === y.since && x.retrying === y.retrying && x.offline === y.offline && x.thinking === y.thinking;
});
