/**
 * «من نحن»: what Rafiq is, what it actually does, and who built it.
 *
 * Every claim here maps to something shipped in this build — the providers come from the
 * same list the Models page uses, the version from package.json. Nothing is decorative copy.
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PROVIDERS } from "../lib/providers";
import { openExternal } from "../lib/links";
import { usePageMenu } from "../components/ContextMenu";
import { PageTop } from "../components/PageTop";
import { Row, Section } from "../features/settings/controls";
import { BrandMark } from "../components/BrandMark";
import {
  ChatIcon,
  CopyIcon,
  ExternalIcon,
  InboxIcon,
  ModelsIcon,
  ShieldIcon,
  SparkIcon,
  TasksIcon,
} from "../components/Icons";
import { DrawnCheck } from "../components/ui";
import { UpdateCard } from "../features/updates/UpdateCard";

import { locale, t } from "../i18n";
import { newsFor, OPEN_EVENT } from "../lib/whatsNew";
const DEVELOPER = {
  // The name in the UI's language; the second line shows it in the other script.
  name: t("أحمد عليوي السفان"),
  nameAr: "أحمد عليوي السفان",
  nameEn: "Ahmed Eliwi AL Saffan",
  github: "https://github.com/AhmadALSaffan",
  handle: "AhmadALSaffan",
};

const FEATURES = [
  {
    Icon: ChatIcon,
    title: t("المحادثات"),
    to: "/chat",
    body: t("احكي معه متل ما بتحكي مع زميل. بيقرأ الملفات اللي بتشير عليها بـ @، بياخد صور ومرفقات، وعنده أوامر بـ / لتلخيص المحادثة وضبط الرد."),
  },
  {
    Icon: TasksIcon,
    title: t("المهام"),
    to: "/tasks",
    body: t("اعطيه شغلة وخلّيه يخلصها لحاله بمجلدك: بيقرأ ويكتب ملفات ويشغّل أوامر، وكذا مهمة بنفس الوقت، وبيوقف ياخد إذنك قبل أي خطوة حسّاسة."),
  },
  {
    Icon: SparkIcon,
    title: t("التصاميم"),
    to: "/designs",
    body: t("صمّم الواجهة قبل ما تبرمجها: أسئلة brief، مهارات تصميم مدمجة بتشتغل مع أي نموذج، معاينة حيّة، وزر يبعت التصميم للجلسة اللي رح تبرمجه."),
  },
  {
    Icon: InboxIcon,
    title: t("شغلي"),
    to: "/work",
    body: t("مهامك من Jira و Linear و GitHub و GitLab بمكان واحد. بتغيّر حالتها، بتعلّق عليها، وبتسلّمها لرفيق يشتغل عليها."),
  },
  {
    Icon: ModelsIcon,
    title: t("أي نموذج"),
    to: "/models",
    body: t("مش مربوط بشركة وحدة. حط مفتاحك لأي مزوّد، أو شغّل نموذج محلي على جهازك بـ Ollama."),
  },
  {
    Icon: ShieldIcon,
    title: t("إذنك أولاً"),
    to: "/settings",
    body: t("كل أداة إلها سياسة: اسأل، اسمح، أو امنع. المفاتيح محفوظة بمدير بيانات الاعتماد تبع ويندوز، ومحادثاتك ومهامك على جهازك."),
  },
] as const;

export function AboutPage() {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);

  function copyLink() {
    void navigator.clipboard.writeText(DEVELOPER.github);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  usePageMenu(() => [
    { id: "github", label: t("افتح صفحة المطوّر على GitHub"), onSelect: () => void openExternal(DEVELOPER.github) },
    { id: "copy-github", label: t("انسخ رابط GitHub"), onSelect: copyLink },
  ]);

  return (
    <div className="home home-slim">
      <PageTop title={t("رفيق.")} line={t("بيحكي عربي، وبيخلّص الشغل")} person="welcome">
        <div className="flex h-[52px] items-start gap-1.5 pt-2.5">
          <span className="tap tap-text num pointer-events-none" dir="ltr">
            v{__APP_VERSION__}
          </span>
          {newsFor(__APP_VERSION__) && (
            <button type="button" className="tap tap-text on-bg" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
              {t("شو الجديد بهالنسخة")}
            </button>
          )}
        </div>
      </PageTop>

      <div className="page-panel p-5">
        <UpdateCard />
        <p className="max-w-[68ch] text-[15px] leading-relaxed">
          {t("رفيق تطبيق سطح مكتب بيربطك بنماذج الذكاء الاصطناعي اللي بتختارها، وبيعطيها أدوات حقيقية تشتغل فيها: تقرأ وتكتب ملفات، تشغّل أوامر، وتتابع مهامك من أنظمة التتبّع. الواجهة عربية من الأساس ومن اليمين لليسار، والشغل كله بيصير على جهازك وتحت عينك — ما في خطوة حسّاسة بتصير من غير ما توافق عليها.")}
        </p>
      </div>

      {/* What it does — each one opens the page it describes. */}
      <div className="page-panel panel-set">
        <Section title={t("شو بيعمل")}>
          {FEATURES.map(({ Icon, title, body, to }) => (
            <Row
              key={title}
              label={
                <span className="flex items-center gap-2.5">
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {title}
                </span>
              }
              hint={body}
            >
              <button type="button" className="tap tap-text tap-field" onClick={() => navigate(to)}>
                {t("افتح")}
              </button>
            </Row>
          ))}
        </Section>
      </div>

      {/* The providers that actually ship — straight from the Models page's list. */}
      <div className="page-panel panel-set">
        <Section title={t("بيشتغل مع")}>
          <ul className="flex flex-wrap gap-x-5 gap-y-2.5 !pt-1">
            {PROVIDERS.filter((provider) => !provider.experimental).map((provider) => (
              <li key={provider.value} className="flex items-center gap-2 text-[13.5px]">
                <BrandMark provider={provider.value} className="h-4 w-4" />
                <bdi>{provider.label}</bdi>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <div className="page-panel mt-3.5 flex flex-wrap items-center gap-4 p-5">
        <Avatar />
        <div className="min-w-52 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-[17px] font-bold">
            {DEVELOPER.name}
            <SyrianFlag />
          </p>
          <p className="text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {locale() === "ar" ? <bdi dir="ltr">{DEVELOPER.nameEn}</bdi> : <bdi dir="rtl">{DEVELOPER.nameAr}</bdi>}
          </p>
          <p className="mt-1 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {t("صمّم رفيق وبناه — من الواجهة العربية لمحرّك الوكيل اللي بيشتغل بالخلفية.")}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="tap tap-text tap-field" onClick={() => void openExternal(DEVELOPER.github)}>
            <BrandMark provider="github" className="h-4 w-4" />
            <span dir="ltr">{DEVELOPER.handle}</span>
            <ExternalIcon className="h-3.5 w-3.5" />
          </button>
          <button type="button" className="tap" onClick={copyLink} aria-label={t("انسخ رابط GitHub")} title={t("انسخ الرابط")}>
            {copied ? <DrawnCheck className="h-4 w-4" /> : <CopyIcon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <p className="mt-4 px-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
        © {new Date().getFullYear()} {DEVELOPER.name} · {t("مبني بـ Tauri و React و Python")}
      </p>
    </div>
  );
}

/**
 * The developer's GitHub picture. It needs the network, so it falls back to the name's
 * first letter on a tinted disc when offline — the card never shows a broken image.
 */
function Avatar() {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[12px] text-2xl font-bold"
      style={{
        background: "var(--color-surface-2)",
        color: "var(--color-ink)",
      }}
    >
      {failed ? (
        t("أ")
      ) : (
        <img
          src={`${DEVELOPER.github}.png?size=160`}
          alt={DEVELOPER.name}
          className="h-full w-full object-cover"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

/** The green Syrian flag: green, white and black, three red stars. */
function SyrianFlag() {
  return (
    <svg viewBox="0 0 900 600" className="h-[0.95em] w-auto shrink-0 rounded-[3px] shadow-sm" role="img" aria-label={t("علم سوريا")}>
      <title>{t("علم سوريا")}</title>
      <rect width="900" height="200" fill="#007a3d" />
      <rect y="200" width="900" height="200" fill="#ffffff" />
      <rect y="400" width="900" height="200" fill="#000000" />
      <polygon points="250.0,234.0 264.8,279.6 312.8,279.6 274.0,307.8 288.8,353.4 250.0,325.2 211.2,353.4 226.0,307.8 187.2,279.6 235.2,279.6" fill="#ce1126" />
      <polygon points="450.0,234.0 464.8,279.6 512.8,279.6 474.0,307.8 488.8,353.4 450.0,325.2 411.2,353.4 426.0,307.8 387.2,279.6 435.2,279.6" fill="#ce1126" />
      <polygon points="650.0,234.0 664.8,279.6 712.8,279.6 674.0,307.8 688.8,353.4 650.0,325.2 611.2,353.4 626.0,307.8 587.2,279.6 635.2,279.6" fill="#ce1126" />
    </svg>
  );
}
