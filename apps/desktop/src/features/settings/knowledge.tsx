/** Settings → Memory: the folders replies can answer from, and how far they've been read. */

import { useCallback, useEffect, useState } from "react";
import type { AppSettings } from "../../lib/types";
import { clearKnowledge, getKnowledgeStatus, rescanKnowledge, type KnowledgeStatus } from "../../lib/api";
import { useUsableModels } from "../../lib/lists";
import { FolderList } from "./FolderList";
import { Section, SelectRow, ToggleRow } from "./controls";
import { intlLocale, t } from "../../i18n";

type Persist = (next: AppSettings) => void;

export function KnowledgeSettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const folders = settings.knowledge_dirs ?? [];
  const [status, setStatus] = useState<KnowledgeStatus | null>(null);

  const refresh = useCallback(() => {
    getKnowledgeStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const count = (n: number) => n.toLocaleString(intlLocale());

  return (
    <Section title={t("مجلد المعرفة")}>
      <FolderList
        folders={folders}
        hint={t("اختار مجلد فيه PDF وWord وملاحظات، ورفيق بيجاوب منه وبيقلك من أي ملف وأي صفحة. القراءة والفهرس على جهازك بس؛ المقاطع اللي بتخص سؤالك هي اللي بتروح للنموذج.")}
        onChange={(knowledge_dirs) => persist({ ...settings, knowledge_dirs })}
        scanning={status?.scanning}
        error={status?.error}
        onScan={() => void rescanKnowledge().then(refresh)}
        onClear={() => void clearKnowledge().then(refresh)}
        status={
          status?.scanning
            ? t("عم يقرأ الملفات… ({0} لهلأ)", { 0: count(status.files) })
            : status
              ? t("{0} ملف · {1} مقطع", { 0: count(status.files), 1: count(status.passages) })
              : t("ما قدرت أعرف حالة الفهرس.")
        }
      >
        {(status?.unread.length ?? 0) > 0 && (
          <p className="set-note" title={status?.unread.join("\n")}>
            {t("ما قدرت أقرأ {0} ملف (غالباً PDF مصوّر بدون نص): {1}", { 0: status?.unread.length ?? 0, 1: status?.unread.slice(0, 3).join(t("، ")) ?? "" })}
          </p>
        )}
      </FolderList>
      {folders.length > 0 && <ScannedPdfs settings={settings} persist={persist} scanned={status?.scanned ?? 0} reading={status?.reading_scans ?? false} />}
    </Section>
  );
}

/** Scanned PDFs read by the vision model (agent core/ocr.py). */
function ScannedPdfs({ settings, persist, scanned, reading }: { settings: AppSettings; persist: Persist; scanned: number; reading: boolean }) {
  const models = useUsableModels();
  const on = settings.knowledge_ocr ?? false;
  return (
    <>
      <ToggleRow
        label={t("اقرأ الـPDF المصوّر كمان")}
        hint={t("كل صفحة بتصير صورة، وموديل الصور بيكتب النص اللي فيها، عربي أو إنجليزي، مع رقم الصفحة. بيكلّف قد ما بيكلّف موديل الصور، أو ببلاش إذا كان محلي. لحد 60 صفحة بالملف، والملف ما بينقرأ مرتين إلا إذا تغيّر.")}
        checked={on}
        onChange={(knowledge_ocr) => persist({ ...settings, knowledge_ocr })}
      />
      {on && (
        <SelectRow
          label={t("موديل الصور")}
          hint={
            settings.vision_model_id
              ? reading
                ? t("عم يقرأ الملفات المصوّرة…")
                : t("انقرأ {0} ملف مصوّر لهلأ.", { 0: scanned })
              : t("اختار موديل بيشوف صور، وإلا ما رح ينقرأ شي.")
          }
          value={settings.vision_model_id ?? ""}
          options={[{ value: "", label: t("ولا واحد") }, ...models.map((m) => ({ value: m.id, label: m.name }))]}
          onChange={(id) => persist({ ...settings, vision_model_id: id || null })}
        />
      )}
    </>
  );
}
