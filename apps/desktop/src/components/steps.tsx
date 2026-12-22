import { useLayoutEffect, useRef, useState } from "react";
import { DiffView } from "./DiffView";
import { AnimatePresence, motion } from "motion/react";
import type { Resolution, ToolCall } from "../lib/types";
import { easeOutExpo } from "../lib/motion";
import { toolLabel } from "../lib/tools";
import { AlertIcon, ShieldIcon, SpinnerIcon, TerminalIcon } from "./Icons";
import { DrawnCheck } from "./ui";

import { t } from "../i18n";
import { Orb } from "./Orb";
import { canAlwaysAllow, needsHold, permissionLabelOf, type PermissionAnswer } from "../lib/permissions";
import { HoldButton } from "./MotionKit";
import { doing } from "../features/chat/WorkStatus";

export function formatArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 1 && typeof entries[0][1] === "string") return String(entries[0][1]);
  return entries.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
}

export function ToolTitle({ name }: { name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <TerminalIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
      <span className="font-medium" style={{ color: "var(--color-ink)" }}>
        {toolLabel(name)}
      </span>
      <span className="truncate font-mono" style={{ color: "var(--color-ink-muted)" }} dir="ltr">
        {name}
      </span>
    </span>
  );
}

/**
 * Text that may be long (a whole scene as JSON, a file, a command's output), kept to a
 * few lines until asked. Clamped by height, not by line count: one line of JSON can wrap
 * into dozens. Without it a single tool card could add a thousand pixels to the chat at
 * once, and the conversation would lurch down as it followed.
 */
function Clamped({ text, maxRem, className, style, dir }: { text: string; maxRem: number; className: string; style: React.CSSProperties; dir: "ltr" | "auto" }) {
  const ref = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 2);
  }, [text, open]);
  return (
    <>
      <pre
        ref={ref}
        className={`${className} ${open ? "max-h-[32rem] overflow-auto" : "overflow-hidden"}`}
        style={{
          ...style,
          maxHeight: open ? undefined : `${maxRem}rem`,
          maskImage: !open && overflows ? "linear-gradient(to bottom, black 60%, transparent)" : undefined,
        }}
        dir={dir}
      >
        {text}
      </pre>
      {(overflows || open) && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="w-full border-t px-4 py-1.5 text-xs transition-colors hover:bg-[var(--color-surface-2)]"
          style={{ borderColor: "var(--color-border)", color: "var(--color-ink-muted)" }}
        >
          {open ? t("إخفاء") : t("عرض الكل ({0} سطر)", { 0: text.split("\n").length })}
        </button>
      )}
    </>
  );
}

/** The arguments in one line, keys sorted: "path: notes.md · query: payment". */
export function argsSubtitle(args: Record<string, unknown>): string {
  return Object.keys(args)
    .sort()
    .map((k) => {
      const v = args[k];
      const text = typeof v === "string" ? v : JSON.stringify(v);
      return `${k}: ${text.length > 48 ? `${text.slice(0, 47)}…` : text}`;
    })
    .join(" · ");
}

/** A tool's output, pretty-printed when it's JSON. */
export function prettyOutput(output: string): { text: string; json: boolean } {
  const trimmed = output.trim();
  if (!/^[[{]/.test(trimmed)) return { text: output, json: false };
  try {
    return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true };
  } catch {
    return { text: output, json: false };
  }
}

type ToolState = "running" | "ok" | "fail" | "interrupted";

/**
 * One tool step. While it runs, it says what it's doing in the present ("reading
 * notes.md…"); once done, what it did. A line of its arguments (keys sorted) under the
 * name, the full arguments a click away, and the output — pretty-printed when it's JSON —
 * sliding open when it lands. A step that never got an answer (the reply stopped) says
 * so. (The states follow 21st.dev's "MCP Tool" component, written for Rafiq.)
 *
 * While it runs it's only a pill with what it's doing; when it lands the pill opens into the
 * card with its result. Once a later step starts (`settled`), a result that went fine folds
 * back behind a toggle, so a long run doesn't bury the conversation in output — a failure
 * stays open.
 */
export function ToolCard({
  tool,
  args,
  result,
  interrupted = false,
  settled = false,
}: {
  tool: string;
  args?: Record<string, unknown>;
  result?: { ok: boolean; output: string };
  /** The reply ended without this call's result. */
  interrupted?: boolean;
  /** A later step started, or the reply is done: an output that went fine folds away. */
  settled?: boolean;
}) {
  const state: ToolState = result ? (result.ok ? "ok" : "fail") : interrupted ? "interrupted" : "running";
  const [inputs, setInputs] = useState(false);
  const [outOpen, setOutOpen] = useState(false);
  const hasArgs = Boolean(args && Object.keys(args).length);
  const out = result ? prettyOutput(result.output) : null;
  const folds = Boolean(result?.ok && settled && out?.text.trim());
  const showOut = Boolean(result && out && (!folds || outOpen));
  const pill = state === "running";
  const color = state === "ok" ? "var(--color-success)" : state === "fail" ? "var(--color-danger)" : state === "interrupted" ? "var(--color-pending)" : "var(--color-ink-muted)";

  return (
    <motion.div
      layout
      transition={{ layout: { type: "spring", visualDuration: 0.4, bounce: 0.12 } }}
      className={`overflow-hidden ${pill ? "w-fit max-w-full" : "w-full"}`}
      style={{ background: "var(--color-surface)", borderRadius: pill ? 10 : 16 }}
    >
      <motion.div layout="position" className={`flex items-start justify-between gap-2 ${pill ? "px-3.5 py-1.5" : "px-4 py-2.5"}`}>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <TerminalIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={state === "running" ? "doing" : "done"}
                initial={{ opacity: 0, y: 4, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className={`truncate font-medium ${state === "running" ? "shimmer-text" : ""}`}
                style={state === "running" ? undefined : { color: "var(--color-ink)" }}
              >
                {state === "running" ? doing(tool, args ?? {}) : toolLabel(tool)}
              </motion.span>
            </AnimatePresence>
          </span>
          {hasArgs && !pill && (
            <span className="truncate ps-[22px] font-mono text-[11px]" style={{ color: "var(--color-ink-muted)" }} dir="ltr" title={argsSubtitle(args!)}>
              {argsSubtitle(args!)}
            </span>
          )}
        </span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={state}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.18 }}
            className="flex shrink-0 items-center gap-1 text-xs"
            style={{ color }}
          >
            {state === "running" && <SpinnerIcon className="h-3.5 w-3.5" />}
            {state === "ok" && <DrawnCheck className="h-3.5 w-3.5" />}
            {(state === "fail" || state === "interrupted") && <AlertIcon className="h-3.5 w-3.5" />}
            {state === "running" ? t("عم ينفّذ") : state === "ok" ? t("تم") : state === "fail" ? t("ما نجح") : t("انقطع")}
          </motion.span>
        </AnimatePresence>
      </motion.div>
      {(hasArgs || folds) && !pill && (
        <>
          <div className="flex border-t" style={{ borderColor: "var(--color-border)" }}>
            {hasArgs && (
              <button
                type="button"
                onClick={() => setInputs((v) => !v)}
                aria-expanded={inputs}
                className="flex-1 px-4 py-1 text-start text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
                style={{ color: "var(--color-ink-muted)" }}
              >
                {t("المدخلات")} {inputs ? "▴" : "▾"}
              </button>
            )}
            {folds && (
              <button
                type="button"
                onClick={() => setOutOpen((v) => !v)}
                aria-expanded={outOpen}
                className={`px-4 py-1 text-[11px] transition-colors hover:bg-[var(--color-surface-2)] ${hasArgs ? "" : "flex-1 text-start"}`}
                style={{ color: "var(--color-ink-muted)" }}
              >
                {t("النتيجة")} {outOpen ? "▴" : "▾"}
              </button>
            )}
          </div>
          <AnimatePresence initial={false}>
            {inputs && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                <Clamped text={JSON.stringify(args, Object.keys(args!).sort(), 2)} maxRem={10} className="whitespace-pre-wrap break-words px-4 pb-2.5 font-mono text-xs" style={{ color: "var(--color-ink-muted)" }} dir="ltr" />
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
      <AnimatePresence initial={false}>
        {showOut && result && out && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.22, ease: "easeIn" } }}
            transition={{ duration: 0.3, ease: easeOutExpo }}
            className="overflow-hidden border-t"
            style={{ borderColor: "var(--color-border)", background: "var(--color-surface-2)" }}
          >
            {out.json && (
              <span className="block px-4 pt-2 font-mono text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>
                json
              </span>
            )}
            <Clamped text={out.text} maxRem={8} className="whitespace-pre-wrap break-words px-4 py-3 font-mono text-xs" style={{ color: result.ok ? "var(--color-ink)" : "var(--color-danger)" }} dir={out.json ? "ltr" : "auto"} />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** What a step was given and what came back, opened under its line. */
export function StepDetails({ args, result }: { args?: Record<string, unknown>; result?: { ok: boolean; output: string } }) {
  const given = args && Object.keys(args).length ? formatArgs(args) : "";
  const out = result?.output.trim() ? prettyOutput(result.output) : null;
  if (!given && !out) return null;
  const part = "whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-relaxed";
  return (
    <div className="my-1.5 overflow-hidden rounded-[10px]" style={{ background: "var(--color-surface)" }}>
      {given && <Clamped text={given} maxRem={8} className={part} style={{ color: "var(--color-ink-muted)" }} dir="ltr" />}
      {out && (
        <div className={given ? "border-t" : ""} style={{ borderColor: "var(--color-border)" }}>
          <Clamped text={out.text} maxRem={8} className={part} style={{ color: result!.ok ? "var(--color-ink)" : "var(--color-danger)" }} dir={out.json ? "ltr" : "auto"} />
        </div>
      )}
    </div>
  );
}

/** What it wants to do, in its own voice. */
function asking(call: ToolCall): string {
  const fresh = Boolean(call.preview && /\(new file|^new: /.test(call.preview));
  switch (call.tool) {
    case "filesystem_write":
      return fresh ? t("بدي أكتب ملف جديد") : t("بدي أكتب فوق ملف موجود");
    case "word_write":
    case "slides_write":
    case "excel_write":
      return t("بدي أعملك ملف");
    case "filesystem_edit":
      return t("بدي أعدّل ملف");
    case "filesystem_delete":
      return t("بدي أحذف ملف");
    case "shell_run":
      return t("بدي أشغّل أمر على جهازك");
    case "process_kill":
      return t("بدي أوقّف برنامج شغّال");
    case "web_fetch":
      return t("بدي أفتح صفحة ويب");
    case "web_search":
      return t("بدي أدوّر على الإنترنت");
    case "memory_save":
      return t("بدي أحفظ شي بالذاكرة");
    case "note_create":
      return t("بدي أكتب ملاحظة جديدة");
    case "note_edit":
      return t("بدي أعدّل ملاحظة إلك");
    case "create_tasks":
      return t("بدي أبلّش مهام بالخلفية");
    case "notify_post":
      return t("بدي أبعت رسالة لقناة الفريق");
    case "spending_cap":
      return t("وصلت حد المصروف");
    default:
      return t("بدي أستعمل «{0}»", { 0: toolLabel(call.tool) });
  }
}

/** The one or two words under it: the file and where, or the group of permissions it's in. */
function askingAbout(call: ToolCall, folder: string | null): React.ReactNode {
  if (call.tool === "spending_cap") return t("الصرف {0}$ والحد {1}$", { 0: String(call.args.spent_usd), 1: String(call.args.limit_usd) });
  const path = typeof call.args.path === "string" ? call.args.path : "";
  if (!path) return permissionLabelOf(call.tool);
  const place = folder?.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return (
    <>
      <bdi>{path}</bdi>
      {place && (
        <>
          {" · "}
          <bdi>{place}</bdi>
        </>
      )}
    </>
  );
}

/**
 * The question itself: what it wants to do, what that changes, and yes or no. Allowing what
 * can't be undone takes a press-and-hold, so a stray click never does it.
 */
export function AskBody({
  call,
  onAnswer,
  busy = false,
  always,
  onAlways,
  folder = null,
  orb = false,
  keys = false,
}: {
  call: ToolCall;
  onAnswer: (answer: PermissionAnswer) => void;
  /** The answer is on its way: no second one meanwhile. */
  busy?: boolean;
  always: boolean;
  onAlways: (on: boolean) => void;
  folder?: string | null;
  /** The working orb waits here instead of the shield. */
  orb?: boolean;
  /** Enter and Escape answer it: said on the buttons. */
  keys?: boolean;
}) {
  const hold = needsHold(call.tool, call.args);
  const args = call.tool === "spending_cap" ? "" : formatArgs(call.args);
  return (
    <div className={`transition-opacity ${busy ? "opacity-60" : ""}`} aria-busy={busy} inert={busy || undefined}>
      <div className="flex items-center gap-[11px]">
        <span className="ask-spot" data-orb={orb ? "ask" : undefined} aria-hidden>
          {!orb && <ShieldIcon className="h-[17px] w-[17px]" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-semibold leading-normal">{asking(call)}</span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--color-ink-muted)" }}>
            {askingAbout(call, folder)}
          </span>
        </span>
      </div>
      {call.tool === "spending_cap" ? (
        <p className="my-2.5 text-[13.5px]">{t("إذا سمحت، بكمّل لحد ما أصرف قد الحد كمان مرة.")}</p>
      ) : call.preview ? (
        <div className="my-2.5">
          <DiffView diff={call.preview} maxHeight="min(13rem, 30vh)" />
        </div>
      ) : args.trim() ? (
        <div className="my-2.5 max-h-[min(13rem,30vh)] overflow-y-auto rounded-[10px]" style={{ background: "var(--color-surface-2)" }}>
          <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-relaxed" dir="ltr">
            {args}
          </pre>
        </div>
      ) : (
        <div className="h-2.5" />
      )}
      {call.review && (
        <p className="mb-2.5 flex items-start gap-1.5 text-xs leading-relaxed" style={{ color: "var(--color-pending)" }}>
          <ShieldIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <span className="font-medium">{t("رأي المراجع:")}</span> {call.review}
          </span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {hold ? (
          <HoldButton onConfirm={() => onAnswer("approved")} className="!rounded-[10px]" style={{ background: "var(--color-danger)", color: "white" }} fill="color-mix(in oklch, black 30%, transparent)">
            {t("اضغط مطوّل للسماح")}
          </HoldButton>
        ) : (
          <button type="button" className="tap tap-text tap-go" onClick={() => onAnswer(always ? "always" : "approved")}>
            {t("اسمح")}
            {keys && <kbd>Enter</kbd>}
          </button>
        )}
        <button type="button" className="tap tap-text tap-field font-medium" onClick={() => onAnswer("denied")}>
          {t("رفض")}
          {keys && <kbd>Esc</kbd>}
        </button>
        {canAlwaysAllow(call.tool) && !hold && (
          <label className="ms-auto flex cursor-pointer items-center gap-2 text-[13px]" style={{ color: "var(--color-ink-muted)" }} title={t("فيك ترجّعها من الإعدادات ← السماحيات")}>
            <input type="checkbox" className="tick-box" checked={always} onChange={(e) => onAlways(e.target.checked)} />
            {t("لا تسألني عن «{0}»", { 0: permissionLabelOf(call.tool) })}
          </label>
        )}
      </div>
    </div>
  );
}

/** The same question where there's no box to dock it over (a task's page), and its verdict. */
export function PermissionCard({
  call,
  resolution,
  onResolve,
  busy = false,
}: {
  call: ToolCall;
  resolution: Resolution;
  onResolve: (resolution: PermissionAnswer) => void;
  busy?: boolean;
}) {
  const [always, setAlways] = useState(false);
  if (resolution === "reviewed") return <ReviewedNote call={call} />;
  if (resolution === "pending")
    return (
      <div className="msg-box p-[13px] pb-3">
        <AskBody call={call} busy={busy} always={always} onAlways={setAlways} onAnswer={onResolve} />
      </div>
    );
  const allowed = resolution === "approved";
  return (
    <p className="appear flex min-w-0 items-center gap-2 text-[13.5px]" style={{ color: "var(--color-ink-muted)" }}>
      <span className="flex shrink-0 items-center gap-2 font-medium" style={{ color: allowed ? "var(--color-success)" : "var(--color-danger)" }}>
        {allowed ? <DrawnCheck className="h-3.5 w-3.5" /> : <AlertIcon className="h-3.5 w-3.5" />}
        {allowed ? t("سمحتله") : t("رفضت")}
      </span>
      <span className="min-w-0 truncate">
        {toolLabel(call.tool)}
        {typeof call.args.path === "string" && (
          <>
            {" · "}
            <bdi>{call.args.path}</bdi>
          </>
        )}
      </span>
    </p>
  );
}

/** A step the smart-approvals reviewer let through: one quiet line, with why. */
function ReviewedNote({ call }: { call: ToolCall }) {
  return (
    <div className="flex items-start gap-2 rounded-[10px] px-3.5 py-2.5 text-xs leading-relaxed" style={{ background: "var(--color-surface-2)", color: "var(--color-ink-muted)" }}>
      <ShieldIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-success)" }} />
      <span>
        <span className="font-medium" style={{ color: "var(--color-success)" }}>
          {t("المراجع سمحله بدون ما يسألك")}
        </span>
        {" · "}
        <span dir="auto">{permissionLabelOf(call.tool)}</span>
        {call.review ? <> — {call.review}</> : null}
      </span>
    </div>
  );
}

export function ThinkingDots({ label = t("رفيق عم يفكّر…") }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-1 text-sm" style={{ color: "var(--color-ink-muted)" }} role="status">
      <Orb size={16} label={label} />
      {label}
    </div>
  );
}
