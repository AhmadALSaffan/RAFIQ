/** Settings → Usage: the smart route, and how much one task or chat may cost. */

import type { AppSettings } from "../../lib/types";
import { useUsableModels } from "../../lib/lists";
import { DollarField } from "./DollarField";
import { Row, Section, SelectRow, ToggleRow } from "./controls";
import { t } from "../../i18n";

type Persist = (next: AppSettings) => void;

export function SavingsSettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const models = useUsableModels();
  const on = settings.smart_route ?? false;

  return (
    <Section title={t("مصاري أقل")}>
      <ToggleRow
        label={t("المسار الذكي")}
        hint={t("السؤال القصير اللي ما بده ملفات ولا أدوات بيروح للنموذج الرخيص، والشغل الكبير بيضل مع النموذج اللي اخترته. كل رد بيقلك مين جاوب.")}
        checked={on}
        onChange={(smart_route) => persist({ ...settings, smart_route })}
      />
      {on && (
        <SelectRow
          label={t("النموذج الرخيص")}
          hint={settings.cheap_model_id ? t("هو اللي بيجاوب الأسئلة القصيرة.") : t("ما رح يشتغل المسار الذكي لحد ما تختار نموذج.")}
          value={settings.cheap_model_id ?? ""}
          options={[{ value: "", label: t("اختار نموذج") }, ...models.map((m) => ({ value: m.id, label: m.name }))]}
          onChange={(id) => persist({ ...settings, cheap_model_id: id || null })}
        />
      )}
      <Row
        label={t("حد لكل مهمة ولكل محادثة")}
        hint={t("لما مهمة أو محادثة توصل حدها، رفيق بيوقف وبيسألك إذا بدك تكمّل. صفر = بلا حد. الفحص قبل كل طلب للنموذج، فالرد الطويل ممكن يتعدّى الحد شوي، والنماذج اللي ما إلها سعر معروف ما بتنحسب.")}
      >
        <DollarField label={t("حد لكل مهمة")} short={t("للمهمة")} value={settings.task_cost_cap_usd ?? 0} onCommit={(task_cost_cap_usd) => persist({ ...settings, task_cost_cap_usd })} />
        <DollarField label={t("حد لكل محادثة")} short={t("للمحادثة")} value={settings.chat_cost_cap_usd ?? 0} onCommit={(chat_cost_cap_usd) => persist({ ...settings, chat_cost_cap_usd })} />
      </Row>
    </Section>
  );
}
