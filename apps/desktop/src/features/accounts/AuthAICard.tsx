/**
 * AuthAI — experimental and unofficial, off by default. This card is the only place it can
 * be switched on, and it says plainly what the user is opting into before they do.
 *
 * The per-app secret is write-only: it goes to the Windows keychain and the UI only ever
 * learns whether one is saved.
 */

import { useEffect, useState } from "react";
import { getAuthAIConfig, saveAuthAIConfig } from "../../lib/api";
import type { AuthAIConfig } from "../../lib/types";
import { Reveal } from "../../components/ui";
import { Row, Switch } from "../settings/controls";

import { t } from "../../i18n";
export function AuthAICard({ onChanged }: { onChanged: () => void }) {
  const [config, setConfig] = useState<AuthAIConfig | null>(null);
  const [relay, setRelay] = useState("");
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAuthAIConfig()
      .then((c) => {
        setConfig(c);
        setRelay(c.relay_url ?? "");
      })
      .catch(() => setConfig(null));
  }, []);

  // The module may be absent (it's optional) — then there's simply nothing to show.
  if (!config) return null;

  async function save(next: { enabled: boolean; withFields?: boolean }) {
    setSaving(true);
    setError(null);
    try {
      const updated = await saveAuthAIConfig({
        enabled: next.enabled,
        relay_url: relay.trim() || null,
        secret: next.withFields && secret.trim() ? secret.trim() : undefined,
      });
      setConfig(updated);
      setSecret("");
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("صار خطأ"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Row
      label={
        <>
          AuthAI <span className="set-note">{t("تجريبي وغير رسمي")}</span>
        </>
      }
      hint={
        <>
          {t("تسجيل دخول بحساب ChatGPT أو Grok أو GitHub Copilot عن طريق relay خارجي.")}{" "}
          {t("AuthAI مشروع مستقل مش تابع لـ OpenAI ولا xAI ولا GitHub. بيسجّل الدخول بنفس الطريقة اللي بتستعملها أدوات هالشركات الرسمية، وحسب توثيقه بيوصّل طلبات ChatGPT لواجهة ChatGPT الداخلية — وهاد مش مسموح رسمياً للتطبيقات التانية. الشركات ممكن توقفه أو تغيّره بأي وقت، واستعماله ممكن يخالف شروطها ويعرّض حسابك للإيقاف. رسائلك بتمرق على الـ relay اللي بتختاره. استعمله لتجارب شخصية بس.")}
        </>
      }
      below={
        <>
          {/* Said plainly before it's on, not only in a hint that has to be opened. */}
          <p className="set-note" style={{ color: "var(--color-pending)" }}>
            {t("ممكن يخالف شروط هالشركات ويعرّض حسابك للإيقاف، ورسائلك بتمرق على خادم خارجي.")}
          </p>
          <Reveal open={config.enabled}>
            <div className="set-field">
              <input value={relay} onChange={(e) => setRelay(e.target.value)} placeholder="https://relay.authai.io" aria-label={t("عنوان الـ relay")} title={t("عنوان الـ relay")} className="input font-mono" dir="ltr" />
              <input
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                type="password"
                placeholder={config.has_secret ? t("••••••••  (اتركه فاضي لتضل القيمة نفسها)") : "App secret"}
                aria-label="App secret"
                className="input font-mono"
                dir="ltr"
                autoComplete="off"
              />
              <button type="button" className="tap tap-m tap-text tap-field" disabled={saving} onClick={() => void save({ enabled: true, withFields: true })}>
                {saved ? t("انحفظ") : t("احفظ")}
              </button>
            </div>
            <p className="set-note mt-1">
              {config.has_secret && <span style={{ color: "var(--color-success)" }}>{t("— محفوظ بخزنة ويندوز")} </span>}
              {t("الـ relay المستضاف بيحتاج app secret من authai.io. إذا مستضيف الـ relay عندك، حط عنوانه وما بتحتاج secret.")}
            </p>
          </Reveal>
          {error && (
            <p className="set-bad" role="alert">
              {error}
            </p>
          )}
        </>
      }
    >
      <Switch checked={config.enabled} onChange={(enabled) => !saving && void save({ enabled })} label={t("فعّل AuthAI")} />
    </Row>
  );
}
