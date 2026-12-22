/** Settings → General: search inside your files — on or off, which folders, how far it got. */

import { useCallback, useEffect, useState } from "react";
import type { AppSettings } from "../../lib/types";
import { clearFileIndex, getFileSearchStatus, rescanFiles, type FileSearchStatus } from "../../lib/api";
import { FolderList } from "./FolderList";
import { Section, ToggleRow } from "./controls";
import { intlLocale, t } from "../../i18n";

type Persist = (next: AppSettings) => void;

export function FileSearchSettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const on = settings.file_search_enabled ?? true;
  const chosen = settings.file_search_dirs ?? [];
  const [status, setStatus] = useState<FileSearchStatus | null>(null);

  const refresh = useCallback(() => {
    getFileSearchStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const folders = chosen.length ? chosen : (status?.folders ?? []);
  const last = status?.last_scan ? new Date(status.last_scan).toLocaleString(intlLocale(), { dateStyle: "short", timeStyle: "short" }) : null;

  return (
    <Section title={t("البحث بملفاتك")}>
      <ToggleRow
        label={t("خلّي رفيق يلاقي ملفاتك من محتواها")}
        hint={t("بتسأله «وين فاتورة شهر 3؟» فبيلاقيها من اللي مكتوب جوّاها. الفهرس على جهازك بس، وما بيطلع منه شي.")}
        checked={on}
        onChange={(next) => persist({ ...settings, file_search_enabled: next })}
      />
      {on && (
        <FolderList
          folders={folders}
          hint={chosen.length ? t("المجلدات اللي اخترتها.") : t("المستندات وسطح المكتب والتنزيلات — ضيف غيرهم إذا بدك.")}
          onChange={(file_search_dirs) => persist({ ...settings, file_search_dirs })}
          scanning={status?.scanning}
          error={status?.error}
          onScan={() => void rescanFiles().then(refresh)}
          onClear={() => void clearFileIndex().then(refresh)}
          status={
            status?.scanning
              ? t("عم يقرأ الملفات… ({0} لهلأ)", { 0: status.files.toLocaleString(intlLocale()) })
              : status
                ? last
                  ? t("{0} ملف بالفهرس · آخر مرة {1}", { 0: status.files.toLocaleString(intlLocale()), 1: last })
                  : t("{0} ملف بالفهرس · أول قراءة بتبلّش بعد شوي من فتح رفيق", { 0: status.files.toLocaleString(intlLocale()) })
                : t("ما قدرت أعرف حالة الفهرس.")
          }
        />
      )}
    </Section>
  );
}
