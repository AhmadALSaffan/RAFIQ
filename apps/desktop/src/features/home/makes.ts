/** What Home's one box can start, and what each needs from the words written in it. */

import { t } from "../../i18n";
import type { NewMotionProject } from "../../lib/api";
import type { ScheduleInput } from "../../lib/types";

export type Make = "chat" | "doc" | "design" | "video" | "schedule";
export const MAKES: Make[] = ["chat", "doc", "design", "video", "schedule"];

export type DocKind = "word" | "excel" | "slides";
export type DesignKind = "site" | "app";
export type Every = "hour" | "day" | "week";

/** The choices beside the box, kept for each kind. */
export interface Choices {
  doc: DocKind;
  design: DesignKind;
  video: NewMotionProject["aspect"];
  every: Every;
  at: string;
  /** 0 = Monday, as the agent counts. */
  weekday: number;
}

export const FIRST_CHOICES = (now = new Date()): Choices => ({ doc: "word", design: "site", video: "16:9", every: "day", at: "09:00", weekday: (now.getDay() + 6) % 7 });

export function askFor(make: Make): string {
  if (make === "doc") return t("عن شو المستند، ولمين؟");
  if (make === "design") return t("شو بدك تصمّم؟ احكي عن المشروع وجوّه");
  if (make === "video") return t("احكي القصة: شو بيصير، وكم مدته؟");
  if (make === "schedule") return t("شو أعمل لحالي؟ مثلاً: لخّصلي أهم الأخبار");
  return t("اسأل، أو اطلب أي شي");
}

/** First words to start from, on a kind nothing was made of yet. */
export function ideasFor(make: Make): string[] {
  if (make === "doc") return [t("عرض سعر لشركة"), t("سيرة ذاتية بالإنجليزي"), t("جدول مصاريف شهري")];
  if (make === "design") return [t("صفحة هبوط لمتجر قهوة"), t("تطبيق حجز ملاعب"), t("لوحة تحكم لمبيعات محل")];
  if (make === "video") return [t("قصة مسبار فويجر بـ 30 ثانية"), t("إعلان لتطبيق جديد"), t("شرح منتج بـ 3 لقطات")];
  if (make === "schedule") return [t("لخّصلي أهم الأخبار"), t("رتّبلي مجلد التنزيلات حسب النوع"), t("اكتبلي خطة يومي من مهامي")];
  return [t("اشرحلي هالعقد ببساطة"), t("رتّبلي مجلد التنزيلات حسب النوع"), t("كيف أوفّر من مصاريفي؟")];
}

/** The message a document is asked for with: the file type said in it, for any model to read. */
export function docMessage(kind: DocKind, text: string): string {
  if (kind === "excel") return t("اعملي ملف Excel: {0}", { 0: text });
  if (kind === "slides") return t("اعملي عرض PowerPoint: {0}", { 0: text });
  return t("اعملي مستند Word: {0}", { 0: text });
}

/** The first line, short enough to be a name. */
export function nameOf(text: string, limit = 48): string {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ");
  if (line.length <= limit) return line;
  const cut = line.slice(0, limit);
  return `${cut.slice(0, cut.lastIndexOf(" ") > limit / 2 ? cut.lastIndexOf(" ") : limit).trimEnd()}…`;
}

const LENGTH = /(\d+(?:[.,]\d+)?)\s*[-–]?\s*(ثانية|ثواني|ثوان|ثانيه|sec|second|сек|دقيقة|دقايق|دقائق|دقيقه|min|мин)/i;

/** How long a video the words ask for, in seconds; 12 when they don't say. */
export function secondsIn(text: string): number {
  const latin = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const found = LENGTH.exec(latin);
  if (!found) return 12;
  const amount = Number(found[1].replace(",", "."));
  const seconds = /^(دق|min|мин)/i.test(found[2]) ? amount * 60 : amount;
  return Math.round(Math.min(600, Math.max(3, seconds)));
}

/** 74 → "1:14". */
export function lengthOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function scheduleFor(text: string, modelId: string, folder: string | null, c: Pick<Choices, "every" | "at" | "weekday">): ScheduleInput {
  return {
    title: nameOf(text),
    prompt: text.trim(),
    model_id: modelId,
    working_dir: folder,
    kind: c.every === "hour" ? "interval" : c.every === "day" ? "daily" : "weekly",
    every_minutes: 60,
    at_time: c.at || "09:00",
    weekdays: [c.weekday],
    enabled: true,
  };
}
