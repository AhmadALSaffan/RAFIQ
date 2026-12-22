/**
 * Suggestions: what people want Rafiq to do next, and what went wrong. The message is
 * written here and leaves the way the user chooses — a GitHub issue ready to post, or an
 * email in their own mail program. Nothing is sent without them.
 */

import { useState } from "react";
import { motion } from "motion/react";
import { BoxTabs } from "../components/BoxTabs";
import { PageTop } from "../components/PageTop";
import { Switch } from "../features/settings/controls";
import { AlertIcon, ChatIcon, CheckCircleIcon, GitIcon, SparkIcon } from "../components/Icons";
import { FEEDBACK_EMAIL, issueUrl, mailUrl, systemLines, type FeedbackKind } from "../lib/feedback";
import { openExternal, openMail } from "../lib/links";
import { locale, t } from "../i18n";
import { AutoTextarea } from "../components/AutoTextarea";

const KINDS: { id: FeedbackKind; label: string; line: string; Icon: typeof SparkIcon }[] = [
  { id: "idea", label: t("اقتراح"), line: t("شو بتتمنى يعمل؟"), Icon: SparkIcon },
  { id: "bug", label: t("مشكلة"), line: t("شو ما زبط معك؟"), Icon: AlertIcon },
  { id: "other", label: t("شي تاني"), line: t("شو ببالك؟"), Icon: ChatIcon },
];

export function FeedbackPage() {
  const [kind, setKind] = useState<FeedbackKind>("idea");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [withSystem, setWithSystem] = useState(true);
  const [sent, setSent] = useState<"github" | "email" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = title.trim().length > 2 && details.trim().length > 5;
  const system = systemLines(__APP_VERSION__, navigator.userAgent, locale());
  const draft = { kind, title, details, withSystem };

  async function send(how: "github" | "email") {
    if (!ready) return;
    setError(null);
    try {
      if (how === "github") await openExternal(issueUrl(draft, system));
      else await openMail(mailUrl(draft, system));
      setSent(how);
    } catch {
      setError(how === "email" ? t("ما في برنامج إيميل مضبوط على جهازك. ابعت لـ {0} من أي مكان.", { 0: FEEDBACK_EMAIL }) : t("ما قدرت أفتح المتصفح."));
    }
  }

  const placeholder =
    kind === "bug" ? t("شو عملت، شو كنت متوقّع يصير، وشو صار فعلاً؟") : kind === "idea" ? t("شو الميزة؟ ولشو رح تستعملها؟") : t("اكتب اللي ببالك…");

  return (
    <div className="home home-slim">
      <PageTop title={t("اقتراحاتك.")} line={KINDS.find((k) => k.id === kind)?.line} person="chat" writing={Boolean(title || details)} cheer={sent ? 1 : 0}>
        <BoxTabs tabs={KINDS} value={kind} onChange={setKind} label={t("نوع الرسالة")} controls="feedback-box" />
      </PageTop>

      <div id="feedback-box" role="tabpanel" className="page-panel flex flex-col gap-4 p-6">
        <label className="flex flex-col gap-1.5">
          <span className="set-name">{t("العنوان")}</span>
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setSent(null);
            }}
            maxLength={120}
            placeholder={kind === "bug" ? t("مثلاً: المربع السريع ما بيفتح") : t("مثلاً: رفيق يقرأ ملفات Excel")}
            className="input w-full"
            dir={title ? "auto" : undefined}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="set-name">{t("التفاصيل")}</span>
          <AutoTextarea
            value={details}
            onChange={(e) => {
              setDetails(e.target.value);
              setSent(null);
            }}
            rows={7}
            maxLength={5000}
            placeholder={placeholder}
            className="input w-full resize-y leading-relaxed"
            dir={details ? "auto" : undefined}
          />
        </label>
        <div className="set-line">
          <div className="set-words">
            <p className="set-name">{t("ضيف معلومات النسخة")}</p>
            <p className="set-note">
              <bdi dir="ltr" className="num">
                {system}
              </bdi>
              {" · "}
              {t("ما في شي تاني: لا ملفاتك ولا محادثاتك ولا مفاتيحك.")}
            </p>
          </div>
          <Switch checked={withSystem} onChange={setWithSystem} label={t("ضيف معلومات النسخة")} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="tap tap-text tap-go" onClick={() => void send("github")} disabled={!ready}>
            <GitIcon className="h-4 w-4" />
            {t("ابعت على GitHub")}
          </button>
          <button type="button" className="tap tap-text tap-field" onClick={() => void send("email")} disabled={!ready}>
            {t("ابعت بالإيميل")}
          </button>
          <p className="set-note ms-1 min-w-52 flex-1">{!ready && (title || details) ? t("اكتب عنوان وكم سطر تفاصيل.") : t("بتنفتح جاهزة، وإنت بتبعتها. الاقتراحات على GitHub عامة.")}</p>
        </div>
        {sent && (
          <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-2 text-sm" style={{ color: "var(--color-success)" }} role="status">
            <CheckCircleIcon className="h-4 w-4" />
            {sent === "github" ? t("فتحتلك الصفحة على GitHub — كبسة «Submit» وبيوصل. شكراً!") : t("فتحتلك الرسالة ببرنامج الإيميل — ابعتها من هناك. شكراً!")}
          </motion.p>
        )}
        {error && (
          <p className="text-sm" style={{ color: "var(--color-danger)" }} role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
