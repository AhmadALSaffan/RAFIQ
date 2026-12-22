/** Settings → General: who reads replies out loud, and with which voice. */

import { useEffect, useState } from "react";
import type { AppSettings } from "../../lib/types";
import { speak, stopSpeaking, windowsVoices, type SpeakProvider } from "../../lib/speech";
import { Row, Section, SelectRow } from "./controls";
import { PickMenu } from "../../components/PickMenu";
import { t } from "../../i18n";

type Persist = (next: AppSettings) => void;


export function VoiceSettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const provider = settings.speak_provider ?? "system";
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);

  useEffect(() => {
    if (provider === "system") void windowsVoices().then(setVoices);
  }, [provider]);

  const arabic = voices.filter((v) => v.lang.toLowerCase().startsWith("ar"));

  async function tryIt() {
    setError(null);
    if (trying) {
      stopSpeaking();
      return;
    }
    setTrying(true);
    try {
      await speak("settings-sample", t("أهلا، أنا رفيق. هيك بيطلع صوتي لما إقرالك الردود."), provider, settings.speak_voice);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrying(false);
    }
  }

  return (
    <Section title={t("الصوت")}>
      <SelectRow
        label={t("مين بيقرأ الردود")}
        hint={t("زر «اسمع» تحت كل رد، والمحادثة الصوتية (زر السماعات جنب المايك). أصوات ويندوز مجانية وما بيطلع شي من جهازك.")}
        value={provider}
        options={[
          { value: "system", label: t("أصوات ويندوز") },
          { value: "openai", label: "OpenAI" },
          { value: "elevenlabs", label: "ElevenLabs" },
          { value: "azure", label: "Azure Speech" },
          { value: "local", label: t("الصوت المحلي (من إعدادات الفيديو)") },
        ]}
        onChange={(v) => persist({ ...settings, speak_provider: v as SpeakProvider, speak_voice: null })}
      />
      <SelectRow
        label={t("مين بيسمعك")}
        hint={t("بيحوّل كلامك لنص، للمايك وللمحادثة الصوتية. ElevenLabs بياخد المفتاح اللي بالإعدادات ← الفيديو، والباقي من نماذجك.")}
        value={settings.listen_provider ?? "auto"}
        options={[
          { value: "auto", label: t("تلقائي") },
          { value: "elevenlabs", label: "ElevenLabs" },
          { value: "groq", label: "Groq" },
          { value: "openai", label: "OpenAI" },
          { value: "azure", label: "Azure" },
        ]}
        onChange={(v) => persist({ ...settings, listen_provider: v as NonNullable<AppSettings["listen_provider"]> })}
      />
      <Row
        label={t("الصوت العربي")}
        hint={
          provider === "system"
            ? arabic.length
              ? t("الردود الإنجليزية والروسية بتنقرأ بصوت ويندوز اللي بلغتها.")
              : t("ما في صوت عربي على ويندوز، فالعربي بينقرأ بالصوت المحلي (إعدادات الفيديو) أو بصوت OpenAI إذا عندك نموذج منه. أو نزّل صوت من إعدادات ويندوز ← الوقت واللغة ← الكلام.")
            : t("اسم الصوت عند المزوّد (فاضي = الافتراضي).")
        }
        below={
          error && (
            <p className="set-bad" role="alert">
              {error}
            </p>
          )
        }
      >
        <button type="button" className="tap tap-text" onClick={() => void tryIt()}>
          {trying ? t("وقّف") : t("جرّب الصوت")}
        </button>
        {provider === "system" ? (
          <PickMenu
            label={t("الصوت العربي")}
            value={settings.speak_voice ?? ""}
            disabled={!arabic.length}
            options={[{ value: "", label: t("تلقائي") }, ...arabic.map((v) => ({ value: v.name, label: v.name }))]}
            onChange={(name) => persist({ ...settings, speak_voice: name || null })}
          />
        ) : (
          <input
            key={provider}
            defaultValue={settings.speak_voice ?? ""}
            onBlur={(e) => persist({ ...settings, speak_voice: e.currentTarget.value.trim() || null })}
            aria-label={t("الصوت العربي")}
            placeholder={provider === "openai" ? "alloy" : provider === "azure" ? "ar-SA-HamedNeural" : ""}
            className="input w-44"
            dir="ltr"
          />
        )}
      </Row>
    </Section>
  );
}
