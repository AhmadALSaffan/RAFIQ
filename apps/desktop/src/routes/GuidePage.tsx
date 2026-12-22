/**
 * «دليل الاستعمال»: how Rafiq works, for someone who has never used an AI agent. Plain words,
 * an example for every idea, and a button to the place where it happens.
 */

import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { t } from "../i18n";
import { PageTop } from "../components/PageTop";
import { Reveal } from "../components/ui";
import {
  AlertIcon,
  ChatIcon,
  ChevronDownIcon,
  FolderIcon,
  GlobeIcon,
  HelpIcon,
  ModelsIcon,
  PaperclipIcon,
  PlugIcon,
  ShieldIcon,
  SparkIcon,
  TasksIcon,
  TerminalIcon,
  WalletIcon,
} from "../components/Icons";

type Section = {
  id: string;
  title: string;
  Icon: typeof ChatIcon;
  body: string[];
  points?: string[];
  example?: { label: string; text: string };
  go?: { label: string; to: string };
};

const START = [
  { Icon: ModelsIcon, title: t("اربط موديل"), body: t("الموديل هو «العقل». سجّل دخول بحساب GitHub Copilot، أو حط مفتاح من شركة متل Anthropic أو OpenAI."), go: "/models", label: t("افتح النماذج") },
  { Icon: FolderIcon, title: t("اختار مجلد"), body: t("من زر المجلد فوق المحادثة اختار المجلد اللي بدك رفيق يشتغل فيه. ما بيلمس شي براته."), go: "/chat", label: t("افتح محادثة") },
  { Icon: ChatIcon, title: t("اكتب طلبك"), body: t("احكي معه متل ما بتحكي مع شخص: شو بدك، وكيف بدك ياه. هو بيخطط وبينفّذ وبيرجعلك."), go: "/chat", label: t("ابدأ") },
];

const SECTIONS: Section[] = [
  {
    id: "what",
    title: t("شو هو رفيق؟"),
    Icon: HelpIcon,
    body: [
      t("برامج المحادثة العادية بتحكي معك بس. رفيق بيحكي وبيشتغل: بيقرأ ملفاتك، بيكتب ملفات جديدة، بيشغّل برامج، بيتصفّح الإنترنت، وبيصمّم واجهات وفيديوهات — على جهازك."),
      t("فكّر فيه هيك: الموديل هو العقل اللي بيفكّر، ورفيق هو الإيدين والأدوات اللي بتخلّي هالعقل يعمل شي حقيقي. هالنوع من البرامج اسمه «وكيل» (Agent)."),
    ],
  },
  {
    id: "model",
    title: t("شو يعني موديل، ومن وين بجيبه؟"),
    Icon: ModelsIcon,
    body: [t("الموديل هو الذكاء الاصطناعي نفسه (متل Claude أو GPT أو Gemini). رفيق ما بيجي معه موديل — إنت بتختار واحد وبتربطه، وفي ثلاث طرق:")],
    points: [
      t("حساب GitHub Copilot: إذا عندك اشتراك، سجّل دخول بضغطة وخلص. أسهل طريقة."),
      t("مفتاح API: بتعمل حساب عند الشركة (Anthropic، OpenAI، Google…) وبتلصق المفتاح. بتدفع على قد ما بتستعمل."),
      t("موديل على جهازك: ببرنامج متل Ollama أو LM Studio. مجاني وما بيطلع شي من جهازك، بس بدو جهاز قوي."),
    ],
    go: { label: t("اربط موديل"), to: "/models" },
  },
  {
    id: "ask",
    title: t("كيف بطلب منه شي؟"),
    Icon: ChatIcon,
    body: [t("اكتب بالعربي أو بأي لغة، متل ما بتشرح لزميل شاطر بس ما بيعرف شي عن شغلك. كل ما وضّحت أكتر، بيطلع الشغل أحسن.")],
    points: [
      t("قول شو بدك بالنتيجة، مش بس الخطوة: «بدي صفحة تعرض منتجاتي» أحسن من «اعمل ملف html»."),
      t("اعطيه أمثلة أو صور: ارفق صورة أو ملف بزر المشبك، أو اسحبه على المحادثة."),
      t("بالشغل الكبير قله «خطط أول وبعدين نفّذ» — بتشوف خطته قبل ما يبلّش."),
      t("إذا ما عجبك شي، قله شو الغلط بالضبط وهو بيصلّحه. ما في داعي تعيد من الأول."),
    ],
    example: { label: t("مثال"), text: t("بمجلد «فواتير» في ملفات PDF. اقرأها وطلّعلي جدول Excel فيه اسم الزبون والمبلغ والتاريخ، ورتّبه حسب التاريخ.") },
    go: { label: t("جرّب هلّق"), to: "/chat" },
  },
  {
    id: "folder",
    title: t("المجلد: وين بيشتغل"),
    Icon: FolderIcon,
    body: [
      t("كل محادثة إلها مجلد. رفيق بيقرأ وبيكتب جوّا هالمجلد بس — هيك بتعرف وين حيكون شغله، وما بيوصل لباقي ملفاتك."),
      t("لتغيّره: اضغط على اسم المجلد فوق المحادثة. إذا ما اخترت، بيشتغل بمجلد خاص فيه."),
    ],
  },
  {
    id: "permissions",
    title: t("هو ما بيعمل شي حسّاس بدون موافقتك"),
    Icon: ShieldIcon,
    body: [t("قبل ما يكتب ملف أو يشغّل أمر أو يعمل أي شي بيغيّر بجهازك، بتطلعلك بطاقة فيها شو بدو يعمل بالضبط، وإنت بتقرر:")],
    points: [
      t("«سماح» وهو بيكمّل الخطوة."),
      t("«رفض» وهو ما بيعملها، وبيشوف شو بيقدر يعمل بدالها أو بيسألك."),
      t("إذا وثقت بنوع معيّن (متل كتابة الملفات)، من الإعدادات ← الصلاحيات خلّيه «سماح تلقائي» وما عاد يسألك عليه."),
    ],
    go: { label: t("الصلاحيات"), to: "/settings?tab=permissions" },
  },
  {
    id: "watch",
    title: t("كيف بعرف شو عم يعمل؟"),
    Icon: TerminalIcon,
    body: [t("وهو شغّال، بيطلع تحت رده سطر بيقلك شو عم يعمل هلّق («عم يقرأ…»، «عم يشغّل…») وقديش صرله.")],
    points: [
      t("كل خطوة بتطلع بالمحادثة كبطاقة: شو الأداة، شو عطاها، وشو رجعتله."),
      t("لما يعمل ملف أو يشغّل أمر، بتنفتح لوحة جانبية: بتفتح الملف وبتشوفه (صفحة ويب بتشتغل، صورة، كود) وبتشوف الأوامر ونتايجها متل الطرفية."),
      t("بدك توقفه؟ زر الإيقاف مكان زر الإرسال."),
    ],
  },
  {
    id: "chat-or-task",
    title: t("محادثة ولا مهمة؟"),
    Icon: TasksIcon,
    body: [t("المحادثة للأخذ والرد. المهمة لشغلة طويلة بتعطيه ياها وبيخلصها لحاله بالخلفية — وفيك تشغّل كذا مهمة بنفس الوقت وتكمّل شغلك.")],
    points: [t("بالمحادثة اكتب # واسم مهمة لتشير عليها، أو اطلب منه يعمل مهام."), t("المهام المجدولة بتشتغل لحالها بوقت بتحدده (كل يوم الصبح مثلاً).")],
    go: { label: t("المهام"), to: "/tasks" },
  },
  {
    id: "files",
    title: t("الصور والملفات"),
    Icon: PaperclipIcon,
    body: [t("ارفق أي صورة أو PDF أو ملف نصي بزر المشبك أو بالسحب. أو اكتب @ واسم ملف من مجلد المحادثة.")],
    points: [
      t("الموديلات اللي بتشوف صور (Claude، GPT، Gemini) بتشوف الصورة نفسها. ما في شي تنزّله."),
      t("إذا موديلك ما بيشوف صور، اختار «موديل الرؤية» من الإعدادات ← الفيديو وهو بيوصفله الصور."),
    ],
  },
  {
    id: "more",
    title: t("شو كمان بيقدر يعمل؟"),
    Icon: SparkIcon,
    body: [t("غير المحادثة والمهام، في صفحات لشغل محدد:")],
    points: [
      t("التصاميم: بيصمّملك واجهة موقع أو تطبيق وبتشوفها حيّة قبل البرمجة."),
      t("موشن: فيديوهات موشن قرافك من وصف بالكلام، وبتصدّرها MP4."),
      t("الربط (MCP): بتوصله بخدمات متل GitHub وNotion وFigma ليشتغل عليها."),
      t("شغلي: مهامك من Jira وLinear وGitHub بمكان واحد، وبتسلّمه ياها."),
      t("الذاكرة: بيتذكّر شغلات عنك بين المحادثات (بتقدر تشوفها وتمسحها)."),
    ],
    go: { label: t("موشن"), to: "/motion" },
  },
  {
    id: "web",
    title: t("الإنترنت"),
    Icon: GlobeIcon,
    body: [t("بيقدر يقرأ صفحات ويدوّر على الإنترنت ليجيب معلومات محدّثة، ويفتح متصفح يضغط ويعبّي فيه — دايماً بإذنك.")],
  },
  {
    id: "cost",
    title: t("قديش بيكلّف؟"),
    Icon: WalletIcon,
    body: [t("رفيق نفسه مجاني. الكلفة من الموديل: مع Copilot ضمن اشتراكك، مع مفتاح API بتدفع للشركة على قد الاستعمال، والموديل المحلي مجاني.")],
    points: [t("صفحة التكلفة بتوريك قديش صرفت اليوم والشهر، وفيك تحط حد يومي."), t("المحادثات الطويلة بتكلّف أكتر — لخّصها بزر «لخّصها» لما يطلعلك.")],
    go: { label: t("التكلفة"), to: "/settings?tab=usage" },
  },
  {
    id: "integrations",
    title: t("وصّله بخدماتك"),
    Icon: PlugIcon,
    body: [t("من الإعدادات ← MCP بتختار خدمة وبتسجّل دخول بضغطة — بعدها بيقدر يقرأ ويعدّل فيها بإذنك.")],
    go: { label: t("خوادم MCP"), to: "/settings?tab=mcp" },
  },
  {
    id: "trouble",
    title: t("لما شي ما يزبط"),
    Icon: AlertIcon,
    body: [t("أغلب المشاكل إلها حل بسيط:")],
    points: [
      t("وقف بالنص؟ اكتب «كمّل» وهو بيكمّل من وين وقف."),
      t("الرد ضعيف أو غلط؟ جرّب موديل أقوى من قائمة الموديلات تحت مربع الكتابة."),
      t("خطأ بالاتصال أو بالمفتاح؟ افتح النماذج، اضغط بالزر اليمين على الموديل واختار «افحص من جديد»."),
      t("شي تقني ما فهمته؟ الإعدادات ← السجلات فيها كل شي صار، فيك تنسخه وتبعته لحدا يساعدك."),
    ],
    go: { label: t("السجلات"), to: "/settings?tab=logs" },
  },
];

const KEYS: [string, string][] = [
  ["Ctrl + K", t("دوّر على أي شي بالتطبيق")],
  ["Enter", t("ابعت الرسالة")],
  ["Shift + Enter", t("سطر جديد")],
  ["/", t("أوامر المحادثة")],
  ["@", t("أشّر على ملف")],
  ["Ctrl + Shift + Space", t("سؤال سريع من أي مكان")],
  ["Ctrl + + / −", t("كبّر وصغّر النص")],
];

const WORDS: [string, string][] = [
  [t("موديل (Model)"), t("الذكاء الاصطناعي اللي بيفكّر ويكتب.")],
  [t("وكيل (Agent)"), t("موديل عنده أدوات بيقدر يعمل فيها شغل، متل رفيق.")],
  [t("أداة (Tool)"), t("شي بيعمله الوكيل: يقرأ ملف، يشغّل أمر، يدوّر بالإنترنت.")],
  [t("برومبت (Prompt)"), t("الرسالة أو التعليمات اللي بتكتبها للموديل.")],
  [t("توكن (Token)"), t("قطعة صغيرة من الكلام؛ الموديلات بتحسب الكلفة والطول فيها.")],
  [t("مهارة (Skill)"), t("تعليمات جاهزة بتعلّم الموديل شغلة محددة.")],
  ["MCP", t("طريقة لتوصيل الوكيل بخدمات تانية متل GitHub وNotion.")],
];

export function GuidePage() {
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(SECTIONS[0].id);
  const line = (id: string, title: string, Icon: typeof ChatIcon, index: number, children: ReactNode) => (
    <li key={id} className="agent" data-open={open === id} style={{ ["--i" as string]: Math.min(index, 10) }}>
      <button type="button" className="agent-line" aria-expanded={open === id} aria-controls={`guide-${id}`} onClick={() => setOpen(open === id ? null : id)}>
        <span className="agent-logo">
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{title}</span>
        <ChevronDownIcon className="agent-chev" />
      </button>
      <Reveal open={open === id}>
        <div id={`guide-${id}`} className="agent-set guide-text">
          {children}
        </div>
      </Reveal>
    </li>
  );

  return (
    <div className="home home-slim">
      <PageTop title={t("الدليل.")} line={t("من الصفر، وبكلام بسيط")} person="thinking" />

      <div className="page-panel">
        <ol className="ways p-3">
          {START.map((s) => (
            <li key={s.title} className="contents">
              <button type="button" className="way" onClick={() => navigate(s.go)}>
                <s.Icon />
                <b>{s.title}</b>
                <small>{s.body}</small>
                <span className="mt-2 text-[13px] font-semibold" style={{ color: "var(--color-accent)" }}>
                  {s.label}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <ul className="agents border-t" style={{ borderColor: "var(--color-border)" }}>
          {SECTIONS.map((s, i) =>
            line(
              s.id,
              s.title,
              s.Icon,
              i,
              <>
                {s.body.map((p) => (
                  <p key={p}>{p}</p>
                ))}
                {s.points && (
                  <ul>
                    {s.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                {s.example && (
                  <figure>
                    <figcaption>{s.example.label}</figcaption>«{s.example.text}»
                  </figure>
                )}
                {s.go && (
                  <button type="button" className="tap tap-text tap-field" onClick={() => navigate(s.go!.to)}>
                    {s.go.label}
                  </button>
                )}
              </>,
            ),
          )}
          {line(
            "keys",
            t("اختصارات"),
            TerminalIcon,
            10,
            <dl className="set-lines">
              {KEYS.map(([key, what]) => (
                <div key={key} className="flex min-h-10 items-center justify-between gap-3">
                  <dt>{what}</dt>
                  <dd>
                    <kbd className="rounded-[7px] border px-1.5 py-0.5 font-mono text-xs" dir="ltr" style={{ borderColor: "var(--color-border)" }}>
                      {key}
                    </kbd>
                  </dd>
                </div>
              ))}
            </dl>,
          )}
          {line(
            "words",
            t("كلمات رح تشوفها"),
            HelpIcon,
            10,
            <dl>
              {WORDS.map(([word, meaning]) => (
                <div key={word} className="py-1.5">
                  <dt className="inline font-semibold">{word}</dt>
                  <dd className="inline" style={{ color: "var(--color-ink-muted)" }}>
                    {" — "}
                    {meaning}
                  </dd>
                </div>
              ))}
            </dl>,
          )}
        </ul>
      </div>
    </div>
  );
}
