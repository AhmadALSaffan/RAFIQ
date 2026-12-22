/**
 * One line under a reply that's still being made, saying what the model is doing right now
 * — reading a file, running a command, writing the answer — and for how long. While it only
 * thinks, the wording moves on every few seconds so a long think never looks frozen.
 */

import { useEffect, useRef, useState } from "react";
import { ShimmerText, TextSwap } from "../../components/LiveText";
import { Orb } from "../../components/Orb";
import { t } from "../../i18n";
import { toolLabel } from "../../lib/tools";
import type { ChatPart } from "../../lib/types";
import { SILENT_TOOLS, type Making } from "./draft";
import { isCard } from "./work";

export const THINKING = [
  t("عم يفكّر…"),
  t("عم يحلّل طلبك…"),
  t("عم يرتّب أفكاره…"),
  t("عم يخطّط للخطوة الجاية…"),
  t("عم يدقّق بالتفاصيل…"),
  t("عم يربط الخيوط ببعض…"),
];

const shortPath = (value: unknown) => (typeof value === "string" ? value.replace(/\\/g, "/").split("/").pop() || value : "");
const firstLine = (value: unknown) => (typeof value === "string" ? value.trim().split("\n")[0] : "");
const shortCommand = (value: unknown) => (typeof value === "string" ? (value.length > 48 ? `${value.slice(0, 48)}…` : value) : "");

/** What a running tool is doing, in a few words. */
export function doing(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case "filesystem_read":
      return t("عم يقرأ {0}…", { 0: shortPath(args.path) });
    case "filesystem_write":
      return t("عم يكتب {0}…", { 0: shortPath(args.path) });
    case "filesystem_edit":
      return t("عم يعدّل {0}…", { 0: shortPath(args.path) });
    case "word_write":
      return t("عم يكتب مستند Word: {0}…", { 0: shortPath(args.path) });
    case "slides_write":
      return t("عم يعمل عرض PowerPoint: {0}…", { 0: shortPath(args.path) });
    case "excel_read":
      return t("عم يقرأ الجدول {0}…", { 0: shortPath(args.path) });
    case "excel_write":
      return t("عم يكتب جدول Excel: {0}…", { 0: shortPath(args.path) });
    case "image_view":
      return t("عم يتفرّج على {0}…", { 0: shortPath(args.path) });
    case "notes_list":
      return t("عم يدوّر بملاحظاتك…");
    case "find_files":
      return t("عم يدوّر بملفاتك…");
    case "knowledge_search":
      return t("عم يدوّر بمجلد المعرفة…");
    case "note_read":
      return t("عم يقرأ ملاحظتك {0}…", { 0: shortPath(args.path) });
    case "note_create":
      return t("عم يكتب ملاحظة: {0}…", { 0: shortCommand(args.title) });
    case "note_edit":
      return t("عم يعدّل ملاحظتك {0}…", { 0: shortPath(args.path) });
    case "filesystem_list":
      return t("عم يتفرّج على الملفات…");
    case "filesystem_delete":
      return t("عم يحذف {0}…", { 0: shortPath(args.path) });
    case "shell_run":
      return t("عم يشغّل: {0}", { 0: shortCommand(args.command ?? firstLine(args.script)) });
    case "web_search":
      return t("عم يدوّر على الإنترنت…");
    case "web_fetch":
      return t("عم يقرأ صفحة من الإنترنت…");
    case "wait_for_tasks":
      return t("ناطر المهام تخلص…");
    case "design_start":
      return t("عم يفتح جلسة تصميم…");
    case "motion_start":
      return t("عم يفتح مشروع موشن…");
    case "design_review":
      return t("عم يراجع التصميم قسم قسم…");
    case "design_slop_check":
      return t("عم يفحص علامات التصميم الآلي…");
    case "motion_review":
      return t("عم يراجع الريل لقطة لقطة…");
    case "issue_read":
      return t("عم يقرأ {0}…", { 0: String(args.key ?? "") });
    case "issue_search":
    case "issue_list":
      return t("عم يدوّر بالمهام…");
    case "issue_create":
      return t("عم ينشئ مهمة…");
    case "issue_split":
      return t("عم يقسّم {0}…", { 0: String(args.key ?? "") });
    case "issue_comment":
      return t("عم يعلّق على {0}…", { 0: String(args.key ?? "") });
    case "schedule_create":
      return t("عم يجدول مهمة…");
    case "notify_post":
      return t("عم يبعت لقناة الفريق…");
    default:
      if (tool.startsWith("browser_")) return t("عم يستعمل المتصفح…");
      if (tool.startsWith("desktop_")) return t("عم يستعمل الشاشة…");
      return t("عم يستعمل «{0}»…", { 0: toolLabel(tool) });
  }
}

export interface Status {
  kind: "tool" | "permission" | "writing" | "thinking";
  text?: string;
  /** What it's making is a card of its own on screen. */
  file?: boolean;
}

/** The line for the latest state of a reply in progress. */
export function statusOf(parts: ChatPart[], coming: Making[] = []): Status {
  if (parts.some((p) => p.kind === "permission" && p.resolution === "pending")) return { kind: "permission", text: t("ناطر موافقتك…") };
  const running = parts.findLast((p) => p.kind === "tool" && p.ok === undefined);
  if (running?.kind === "tool") return { kind: "tool", text: doing(running.tool, running.args ?? {}), file: isCard(running.tool, String(running.args?.path ?? ""), running.loose) };
  const making = coming[coming.length - 1];
  if (making && !SILENT_TOOLS.has(making.tool)) {
    if (making.path) return { kind: "tool", text: doing(making.tool, { path: making.path }), file: isCard(making.tool, making.path, making.loose) };
    return { kind: "tool", text: t("عم يجهّز «{0}»…", { 0: toolLabel(making.tool) }) };
  }
  if (parts[parts.length - 1]?.kind === "text") return { kind: "writing", text: t("عم يكتب الرد…") };
  return { kind: "thinking" };
}

/** The same line on its own, for work that isn't a chat reply (a task's page). */
export function WorkStatus({ since }: { /** When the work began (ms). */ since?: number }) {
  const opened = useRef(Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - (since ?? opened.current)) / 1000));
  const text = THINKING[Math.floor(seconds / 5) % THINKING.length];
  return (
    <div className="work-line">
      <span className="sr-only" role="status">
        {THINKING[0]}
      </span>
      <span className="work-slot" aria-hidden>
        <Orb size={17} />
      </span>
      <TextSwap text={text} className="min-w-0">
        <ShimmerText>{text}</ShimmerText>
      </TextSwap>
      <span className="num shrink-0 text-[12.5px] opacity-75">{seconds < 60 ? t("{0} ث", { 0: seconds }) : t("{0} د {1} ث", { 0: Math.floor(seconds / 60), 1: seconds % 60 })}</span>
    </div>
  );
}
