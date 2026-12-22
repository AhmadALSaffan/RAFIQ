/** «What does Rafiq know about me»: everything it remembers, in one place, to edit or erase. */

import { updateSettings } from "../lib/api";
import { useCell } from "../lib/cached";
import { memoriesCell, settingsCell } from "../lib/lists";
import { notifyFailed } from "../lib/toast";
import { LoadFailed } from "../components/ui";
import type { AppSettings } from "../lib/types";
import { MemorySettings } from "../features/settings/memory";
import { PageTop } from "../components/PageTop";
import { t } from "../i18n";

export function MemoryPage() {
  const { data: settings, error, refresh } = useCell(settingsCell);
  const count = useCell(memoriesCell).data?.length ?? 0;

  function persist(next: AppSettings) {
    settingsCell.set(next);
    updateSettings(next).catch((e) => {
      notifyFailed(t("ما قدرت أحفظ الإعدادات"), e);
      void refresh();
    });
  }

  return (
    <div className="home">
      <PageTop title={t("شو بيعرف رفيق عني.")} line={count ? t("متذكّر {0}، وكلهم هون", { 0: count }) : t("ولا شي بعد")} person="thinking" />
      <div className="set-wrap">
        <div className="page-panel px-6 pb-6">
          {error && !settings && <LoadFailed className="mt-6" text={t("ما قدرت أحمّل الإعدادات.")} error={error} onRetry={() => void refresh()} />}
          {settings && <MemorySettings settings={settings} persist={persist} />}
        </div>
      </div>
    </div>
  );
}
