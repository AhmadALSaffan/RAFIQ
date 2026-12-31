/**
 * "What's new": after an update installs, the new version shows what changed — a short
 * video and the main points — until the user closes it themselves (closing Rafiq with it
 * open brings it back next time). A fresh install doesn't (the welcome covers it), and a
 * version with nothing listed here passes silently.
 *
 * The video lives online (its links are in the entry: an .mp4 or a YouTube video, one per
 * language), so the installer doesn't carry it; offline, the dialog shows the points alone.
 */

import { t, type Locale } from "../i18n";
import chatgptPicture from "../assets/whats-new/0.5.6.webp";
import boardPicture from "../assets/whats-new/0.5.9.webp";
import speedAr from "../assets/whats-new/0.5.11-ar.webp";
import speedEn from "../assets/whats-new/0.5.11-en.webp";
import speedRu from "../assets/whats-new/0.5.11-ru.webp";
import screenAr from "../assets/whats-new/0.5.12-ar.webp";
import screenEn from "../assets/whats-new/0.5.12-en.webp";
import screenRu from "../assets/whats-new/0.5.12-ru.webp";
import councilAr from "../assets/whats-new/0.5.13-ar.webp";
import councilEn from "../assets/whats-new/0.5.13-en.webp";
import councilRu from "../assets/whats-new/0.5.13-ru.webp";
import phoneAr from "../assets/whats-new/0.5.15-ar.webp";
import phoneEn from "../assets/whats-new/0.5.15-en.webp";
import phoneRu from "../assets/whats-new/0.5.15-ru.webp";
import sandboxAr from "../assets/whats-new/0.5.16-ar.webp";
import sandboxEn from "../assets/whats-new/0.5.16-en.webp";
import sandboxRu from "../assets/whats-new/0.5.16-ru.webp";
import terminalAr from "../assets/whats-new/0.5.17-ar.webp";
import terminalEn from "../assets/whats-new/0.5.17-en.webp";
import terminalRu from "../assets/whats-new/0.5.17-ru.webp";
import arabicTerminalAr from "../assets/whats-new/0.5.18-ar.webp";
import arabicTerminalEn from "../assets/whats-new/0.5.18-en.webp";
import arabicTerminalRu from "../assets/whats-new/0.5.18-ru.webp";
import testAr from "../assets/whats-new/0.6.1-ar.webp";
import testEn from "../assets/whats-new/0.6.1-en.webp";
import testRu from "../assets/whats-new/0.6.1-ru.webp";
import redesignAr from "../assets/whats-new/0.6.0-ar.webp";
import redesignEn from "../assets/whats-new/0.6.0-en.webp";
import redesignRu from "../assets/whats-new/0.6.0-ru.webp";

// The version whose dialog the user closed. (A new key: the first builds marked a version
// seen as soon as it opened, shown or not.)
export const SEEN_KEY = "rafiq-whats-new-closed";
/** Fired on window to open the dialog again (the About page's "What's new"). */
export const OPEN_EVENT = "rafiq:whats-new";

export interface ReleaseNews {
  version: string;
  /** The video in each language (a direct .mp4 link or a YouTube link). A language without
   *  its own gets the Arabic one; none at all = the release's whats-new.mp4. */
  videos?: Partial<Record<Locale, string>>;
  /** A picture instead of a video (shipped with the app, so it shows offline too). */
  image?: string;
  /** The picture in each language, when its words are written on it (falls back to the
   *  Arabic one, then `image`). */
  images?: Partial<Record<Locale, string>>;
  title: () => string;
  points: () => string[];
}

// Since 0.5.8 the videos ride on the release itself (its assets), not on a video host.
const RELEASE_VIDEO = (version: string, lang: Locale) => `https://github.com/AhmadALSaffan/RAFIQ/releases/download/v${version}/whats-new-${lang}.mp4`;

export const NEWS: ReleaseNews[] = [
  {
    version: "0.6.1",
    images: { ar: testAr, en: testEn, ru: testRu },
    title: () => t("اختبر معرفة وكيلك"),
    points: () => [
      t("زر جديد بيعمل أسئلة من ملفاتك وبيقلّك بكم سؤال لقى المقطع الصح، ووين غلط"),
      t("الوكيل صار بيقرأ ملفات PDF وWord، والمصدر بيقلّك رقم الصفحة"),
      t("ترتيب أذكى للنتائج: موديل بيقرأ أحسن المقاطع وبيحط الجواب بالأول، والاختبار بيقلّك إذا بيستاهل"),
      t("رفيق بالتيرمنال انكتب من جديد: مكان الكتابة ثابت تحت، والعربي بيطلع صح"),
      t("اكتب rafiq update بالتيرمنال ليتحدّث لحاله"),
    ],
  },
  {
    version: "0.6.0",
    images: { ar: redesignAr, en: redesignEn, ru: redesignRu },
    title: () => t("رفيق بشكل جديد"),
    points: () => [
      t("تصميم جديد لكل الصفحات، بالفاتح والغامق، وبنمط واحد من أول شاشة لآخر إعداد"),
      t("صفحة رئيسية بتبدأ منها أي شي: محادثة، مستند، تصميم، فيديو، أو مهمة مجدولة"),
      t("محادثات أسرع وأسلس، بتكمّل الرد المقطوع وبتحفظ اللي ما بعته"),
      t("أفلام 3D واقعية من كم كلمة: لقطات جاهزة، وأماكن وكواكب ومجسّمات حقيقية"),
      t("إضافة موديل بثلاث خطوات، وتبديل المفتاح المنتهي بدون ما تعيد الوكيل"),
    ],
  },
  {
    version: "0.5.20",
    title: () => t("وكيلك بيعرف ملفاتك"),
    points: () => [
      t("ضيف مجلد لأي وكيل من بطاقته بصفحة النماذج، وبيجاوب منه مع رابط لكل مصدر"),
      t("الرابط بيفتح الملف على نفس الأسطر اللي جاوب منها"),
      t("سؤال بالعربي بيلاقي جوابه بملف إنجليزي"),
      t("ولا وكيل تاني بيقرأ المجلد، وبتعرف دايماً لوين بيروح النص"),
    ],
  },
  {
    version: "0.5.19",
    title: () => t("أسرع، وبلغتك"),
    points: () => [
      t("الموديلات المحلية صارت ترد فوراً: رفيق بيقرأ المحادثة سلف، وبيشغّل Ollama لحاله إذا كان مسكّر"),
      t("سرعة الموديل تحت كل رد: كم توكن بالثانية، وبعد قديش طلعت أول كلمة"),
      t("الرد دايماً بلغة رسالتك، حتى مع الموديلات الصغيرة"),
      t("على الماك: GitHub Copilot، وحساب رفيق والجوال، وتغيير اختصارات الشاشة"),
    ],
  },
  {
    version: "0.5.18",
    images: { ar: arabicTerminalAr, en: arabicTerminalEn, ru: arabicTerminalRu },
    title: () => t("تيرمينال بيحكي عربي"),
    points: () => [
      t("نزّل الطرفية لحالها بدون التطبيق: irm rafiqagent.com/install.ps1 | iex"),
      t("بوضع «يسأل» بيستأذنك قبل كل خطوة، وبتشوف التعديل قبل ما يصير"),
      t("أوامر جديدة: rafiq -p للرد السريع، rafiq -c لتكمّل، /review و /commit و /context و /export و /doctor"),
      t("ضيف موديل من التيرمينال بـ /model add، وأوامرك إنت بملفات .rafiq/commands"),
      t("/status و /cost والقوائم بتفتح شاشة لحالها، وEsc بيرجّعك أو بيوقف الرد"),
    ],
  },
  {
    version: "0.5.17",
    images: { ar: terminalAr, en: terminalEn, ru: terminalRu },
    title: () => t("رفيق بالتيرمينال"),
    points: () => [
      t("اكتب rafiq بأي تيرمينال: محادثة كاملة متل التطبيق، وبتشتغل بدون ما تفتحه"),
      t("أوامر متل /model و /mode و /resume، وتبديل الوضع بـ Shift+Tab، واللغة بـ /lang"),
      t("رفيق جوّا محرّرات الكود: Zed و JetBrains عن طريق ACP"),
      t("الموافقات الذكية: مراجع بيسمح بالخطوات الآمنة لحاله وبيسألك عن الباقي"),
      t("نموذج مجاني على جهازك بكبسة، وقراءة الـPDF المصوّر، ومهارات جاهزة"),
    ],
  },
  {
    version: "0.5.16",
    images: { ar: sandboxAr, en: sandboxEn, ru: sandboxRu },
    title: () => t("كل أمر بحدوده"),
    points: () => [
      t("عزل صارم للأوامر: الأمر بيكتب بس جوّا مجلد الشغل، والنظام نفسه بيرفض أي كتابة برّاه"),
      t("مع العزل الصارم، بتقدر تخلّي الأوامر تشتغل لحالها بدون ما تسألك"),
      t("إذا خلص وقت الأمر أو وقّفت المهمة، بيتسكّر هو وكل شي فتحه"),
      t("من الإعدادات ← الصلاحيات ← عزل الأوامر"),
    ],
  },
  {
    version: "0.5.15",
    images: { ar: phoneAr, en: phoneEn, ru: phoneRu },
    title: () => t("رفيق صار على جوالك"),
    points: () => [
      t("ابعت مهمة لكمبيوترك من تطبيق الجوال، واختار الموديل من هناك"),
      t("تابع الخطوات، ووافق أو ارفض أي أمر أو تعديل من جوالك"),
      t("كل شي مشفّر بين أجهزتك، والشغل كله بيتم على كمبيوترك"),
      t("خدمة اختيارية بـ 9.99$ بالشهر، وباقي رفيق بيضل مجاني وبدون حساب"),
    ],
  },
  {
    version: "0.5.14",
    videos: { ar: RELEASE_VIDEO("0.5.14", "ar"), en: RELEASE_VIDEO("0.5.14", "en"), ru: RELEASE_VIDEO("0.5.14", "ru") },
    title: () => t("جواب من ملفاتك بمصدره، ومصروف أقل"),
    points: () => [
      t("مجلد المعرفة: رفيق بيجاوب من ملفاتك وبيقلك من أي ملف وأي صفحة"),
      t("«شو بيعرف رفيق عني»: صفحة بتعرض كل اللي متذكّره، عدّل أو امسح أي سطر"),
      t("المسار الذكي: السؤال البسيط بيروح لنموذج رخيص، وكل رد بيقلك مين جاوب"),
      t("حد مصروف لكل مهمة أو محادثة: توصله، رفيق بيوقف وبيسألك"),
      t("قارن نموذجين: نفس السؤال جنب بعض، الجواب والسعر والسرعة"),
    ],
  },
  {
    version: "0.5.13",
    images: { ar: councilAr, en: councilEn, ru: councilRu },
    title: () => t("نماذج بتتناقش، راديو عن يومك، ومساعد بيلاحظ"),
    points: () => [
      t("مجلس النماذج: كل نموذج بيجاوب لحاله، بينتقدوا بعض، وبيطلع قرار واحد مع نقاط الخلاف"),
      t("راديو الصبح: حلقة صوتية عن يومك كل صبح، وبتقدر تسأله عنها بصوتك"),
      t("رفيق بيلاحظ اللي بتكرره ويقترح يعمله عنك، كله على جهازك وبموافقتك"),
      t("ElevenLabs صار بيسمعك كمان، وتصلّح المايك مع نماذج Groq"),
    ],
  },
  {
    version: "0.5.12",
    images: { ar: screenAr, en: screenEn, ru: screenRu },
    title: () => t("رفيق صار يشوف شاشتك، ويحكي معك"),
    points: () => [
      t("اسأل عن شاشتك: Ctrl+Alt+S، حدّد الجزء، واسأل عنه أو ترجمه أو طلّع نصه"),
      t("محادثة صوتية: احكي، رفيق بيرد بصوت وبيرجع يسمعك، وزر «اسمع» تحت كل رد"),
      t("مهام بتشتغل لحالها لما ينزل ملف على مجلد، أو تنسخ نص، أو ينفتح برنامج"),
      t("لاقي ملفاتك من محتواها: «وين فاتورة شهر 3؟»، والفهرس على جهازك بس"),
      t("لحد 4 محادثات جنب بعض، و3D أغنى بالموشن مع أشياء جاهزة ونسخ أماكن حقيقية"),
    ],
  },
  {
    version: "0.5.11",
    images: { ar: speedAr, en: speedEn, ru: speedRu },
    title: () => t("رفيق صار أخف على جهازك وأسرع بالشغل"),
    points: () => [
      t("الموشن والتصميم والملاحظات ما بيتحمّلوا إلا لما تفتحهم، ومحرّك الموشن بيشتغل بس جوّا المشروع"),
      t("الموشن ما عاد يعلّق وهو عم يشتغل، وكل معاينات الـ 3D على سياق رسوم واحد"),
      t("التنقل بين الصفحات أسرع: الكرة الأرضية بتنبني مرة وحدة وبترسم بنص الشغل"),
      t("المهام أسرع وأوفر: أداة بتعدّل جزء من الملف، وسكربتات بتشتغل صح مع العربي"),
      t("الكرة المضيئة ما عادت تعلق فوق الرد"),
    ],
  },
  {
    version: "0.5.10",
    videos: { ar: RELEASE_VIDEO("0.5.10", "ar"), en: RELEASE_VIDEO("0.5.10", "en"), ru: RELEASE_VIDEO("0.5.10", "ru") },
    title: () => t("تصميم أذكى، وحركة بتحكيلك شو عم يصير"),
    points: () => [
      t("كل تصميم بياخد اتجاه فني من 13، فالمواقع ما عادت تطلع متل بعض"),
      t("3 نسخ بديلة لنفس الصفحة، وبتعتمد اللي بتعجبك"),
      t("حدد كذا جزء بالتصميم، واكتب لكل واحد شو بدك يتغيّر"),
      t("«رجّع» و«قبل وبعد» تحت كل رد بالتصميم، والصفحة بتنبني قدامك وهو عم يكتبها"),
      t("الشات بيبيّن شو عم يعمل خطوة بخطوة، والأوامر الخطيرة بدها ضغطة مطوّلة"),
    ],
  },
  {
    version: "0.5.9",
    image: boardPicture,
    title: () => t("صمّم تطبيقك على لوحة وحدة"),
    points: () => [
      t("تصميم تطبيقات: كل شاشة بإطار جوال على لوحة وحدة، والهوية أولاً"),
      t("صدّر اللوحة ملف HTML واحد، بينفتح بأي متصفح"),
      t("أشكال جديدة بالموشن: 12 شكل 2D، وقلب ونجمة وبرق وأحجار ومزهريات 3D"),
      t("موسيقى بـ 12 ستايل جاهز، وآلات عربية: عود وقانون وناي ودربكة"),
      t("8 مؤثرات صوتية جديدة"),
    ],
  },
  {
    version: "0.5.8",
    videos: { ar: RELEASE_VIDEO("0.5.8", "ar"), en: RELEASE_VIDEO("0.5.8", "en"), ru: RELEASE_VIDEO("0.5.8", "ru") },
    title: () => t("3D جوا الموشن، وموسيقى لكل فيديو"),
    points: () => [
      t("الموديلات صارت تبني مشاهد 3D جوا الموشن: كواكب بخرائط حقيقية، نص عربي مجسّم، جزيئات، كاميرا وإضاءة"),
      t("موسيقى بيألّفها الموديل لكل فيديو، وما في صوت إلا إذا طلبته"),
      t("المركز الإبداعي: التصاميم والموشن والملاحظات ورا زر واحد"),
      t("دائرة جنب موديل ChatGPT بتعرض استخدام خطتك، وتنبيه واضح لما توصل للحد"),
      t("لودر جديد بيطلع من زر الإرسال، والموديلات القوية بتبدع على راحتها"),
    ],
  },
  {
    version: "0.5.6",
    image: chatgptPicture,
    title: () => t("سجّل دخول بـ ChatGPT واستخدم خطتك"),
    points: () => [
      t("ربط حساب ChatGPT (Plus أو Pro) من الإعدادات ← الحسابات المتصلة، أو وأنت عم تضيف موديل"),
      t("طلبات رفيق بتنحسب من خطتك — بدون مفتاح API ولا دفع إضافي"),
      t("بتختار أي موديل متاح بخطتك، وبيشتغل بالمحادثات والمهام"),
      t("الدخول من صفحة OpenAI نفسها — رفيق ما بيشوف كلمة السر"),
    ],
  },
  {
    version: "0.5.5",
    videos: {
      ar: "https://ik.imagekit.io/ahmadalsaffan/Rafiq_Updates/v14-notes.mp4",
      en: "https://ik.imagekit.io/ahmadalsaffan/Rafiq_Updates/v14-notes-en.mp4",
      ru: "https://ik.imagekit.io/ahmadalsaffan/Rafiq_Updates/v14-notes-ru.mp4",
    },
    title: () => t("ملاحظاتك، بالعربي والإنجليزي سوا"),
    points: () => [
      t("صفحة «ملاحظات»: كل ملاحظة ملف Markdown بمجلدك، بمجلدات وبحث وتثبيت"),
      t("كل سطر بياخد اتجاهه من كلامه، والكلمات الإنجليزية جوّا الجملة العربية بتضل بمحلها"),
      t("«ساعدني» بيرتّب أو يكمّل أو يترجم أو يصحّح النص اللي محدّده"),
      t("احفظ أي رد كملاحظة، وشاور على ملاحظاتك بالمحادثة من @"),
      t("افتح أي ملف Markdown من الويندوز برفيق، وصدّره PDF أو Word"),
    ],
  },
];

export function newsFor(version: string): ReleaseNews | undefined {
  return NEWS.find((n) => n.version === version);
}

/** The release's picture in this language, if it has one. */
export function imageFor(news: ReleaseNews, lang: Locale): string | undefined {
  return news.images?.[lang] ?? news.images?.ar ?? news.image;
}

export function videoUrl(news: ReleaseNews, lang: Locale): string {
  return news.videos?.[lang] ?? news.videos?.ar ?? `https://github.com/AhmadALSaffan/RAFIQ/releases/download/v${news.version}/whats-new.mp4`;
}

/** The video's id when the link is a YouTube one (watch, youtu.be, shorts or embed). */
export function youtubeId(url: string): string | null {
  const match = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  return match ? match[1] : null;
}

export function releaseUrl(version: string): string {
  return `https://github.com/AhmadALSaffan/RAFIQ/releases/tag/v${version}`;
}

/**
 * Whether this launch shows the dialog. `closed` is the version whose dialog the user
 * closed last; with none, `usedBefore` (a model added, or the welcome finished) tells an
 * update from a first install.
 */
export function shouldShow(current: string, closed: string | null, usedBefore: boolean): boolean {
  if (closed === current) return false;
  if (closed === null && !usedBefore) return false;
  return Boolean(newsFor(current));
}

export function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export function markSeen(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {
    // shown again next time — harmless
  }
}
