/** Settings: the list of parts beside the one that's open, in one box. */

import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { getSettings, getWorkspace, updateSettings } from "../lib/api";
import { useCell } from "../lib/cached";
import { notesCell, settingsCell } from "../lib/lists";
import { notifyFailed } from "../lib/toast";
import { pickFolder, revealPath } from "../lib/folders";
import { DrawnCheck, LoadFailed } from "../components/ui";
import { FileIcon, GlobeIcon, LaptopIcon, LinkIcon, MovieIcon, PinIcon, PlugIcon, SettingsIcon, ShieldIcon, TasksIcon, TerminalIcon, VolumeIcon, WalletIcon } from "../components/Icons";
import { ActionProgress } from "../components/Feedback";
import { PageTop } from "../components/PageTop";
import { PickMenu } from "../components/PickMenu";
import { Segments } from "../components/Segments";
import { ConnectedAccountsSection } from "../features/accounts/ConnectedAccountsSection";
import { Row, Section, SliderRow, ToggleRow } from "../features/settings/controls";
import { BackgroundSettings, EditorSettings, SandboxSettings, SmartApprovalSettings, TasksSettings, WebSettings } from "../features/settings/sections";
import { VoiceSettings } from "../features/settings/voice";
import { FileSearchSettings } from "../features/settings/fileSearch";
import { AmbientSettings } from "../features/settings/ambient";
import { KnowledgeSettings } from "../features/settings/knowledge";
import { SavingsSettings } from "../features/settings/savings";
import { McpSettings } from "../features/settings/mcp";
import { MemorySettings } from "../features/settings/memory";
import { UsageSettings } from "../features/settings/usage";
import { BackupSection } from "../features/settings/backup";
import { LogsSettings } from "../features/settings/logs";
import { MotionSettings } from "../features/settings/motion";
import type { AppSettings, PermissionKey, PermissionMode } from "../lib/types";
import { usePageMenu } from "../components/ContextMenu";
import { LIST_MAX, LIST_MIN, READING_LABELS, resetLayout, setLayout, useLayout, type ReadingWidth } from "../lib/layout";
import { TEXT_SIZES, TEXT_SIZE_LABELS, setTextSize, useTextSize } from "../lib/textSize";
import { LOCALES, locale, setLocale, t } from "../i18n";
import { roving } from "../lib/keyboard";
import { MODE_LABEL, PERMISSION_ROWS } from "../lib/permissions";

/** Where the files of sessions without a folder end up, and where the notes are. */
function StorageSection() {
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    getWorkspace()
      .then(setWorkspace)
      .catch(() => setWorkspace(null));
  }, []);

  async function open() {
    if (!workspace) return;
    const ok = await revealPath(workspace);
    if (!ok) setNote(t("افتح المسار يدوياً — فتح المجلد بيشتغل من التطبيق بس."));
  }

  return (
    <Section title={t("مكان الملفات")}>
      <Row
        label={t("مجلد رفيق")}
        hint={
          <>
            {t("أي مهمة أو تصميم ما حددت إله مجلد، رفيق بيعطيه مجلد خاص فيه هون باسم الجلسة — فما بتضيع ملفاتك ولا بتنرمي بمجلد المستخدم.")} {t("المحادثات والمهام والمرفقات نفسها بتنحفظ بقاعدة بيانات التطبيق:")}{" "}
            <span className="font-mono" dir="ltr">
              %APPDATA%/Rafiq
            </span>{" "}
            {t("— وبتضل موجودة حتى لو حدّثت التطبيق.")}
          </>
        }
        below={<Path path={workspace} note={note} />}
      >
        <button type="button" className="tap tap-text tap-field" onClick={() => void open()} disabled={!workspace}>
          {t("افتح المجلد")}
        </button>
      </Row>
      <NotesFolder />
      <OpenModeRow />
    </Section>
  );
}

/** A folder's address, on its own line. */
function Path({ path, note }: { path: string | null; note?: string | null }) {
  return (
    <>
      <p className="truncate font-mono text-xs" title={path ?? ""} style={{ color: "var(--color-ink-muted)" }}>
        <bdi dir="ltr">{path ?? "…"}</bdi>
      </p>
      {note && (
        <p className="mt-1 text-xs" role="status">
          {note}
        </p>
      )}
    </>
  );
}

/** Where the notes live: Documents/Rafiq/notes, or a folder the user picks (OneDrive, say). */
function NotesFolder() {
  const { data: tree, refresh } = useCell(notesCell, { maxAge: 60_000 });
  const root = tree?.root ?? null;
  const custom = Boolean(tree && tree.root !== tree.default_root);
  const [busy, setBusy] = useState(false);

  async function choose(dir: string | null) {
    setBusy(true);
    try {
      const settings = await getSettings();
      await updateSettings({ ...settings, notes_dir: dir });
      await refresh();
    } catch (e) {
      notifyFailed(t("ما قدرت أحفظ الإعدادات"), e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Row label={t("مجلد الملاحظات")} hint={t("كل ملاحظة ملف Markdown هون. اختار مجلد على OneDrive مثلاً لتوصل لملاحظاتك من أي جهاز.")} below={<Path path={root} />}>
      {custom && (
        <button type="button" className="tap tap-text" disabled={busy} onClick={() => void choose(null)}>
          {t("رجّع الافتراضي")}
        </button>
      )}
      <button
        type="button"
        className="tap tap-text"
        disabled={busy}
        onClick={async () => {
          const picked = await pickFolder(root ?? undefined);
          if (picked) await choose(picked);
        }}
      >
        {t("غيّر")}
      </button>
      <button type="button" className="tap tap-text tap-field" disabled={!root} onClick={() => root && void revealPath(root)}>
        {t("افتح المجلد")}
      </button>
    </Row>
  );
}

/** How a Markdown file opened from Windows opens: ask, the light window, or the full app. */
function OpenModeRow() {
  const [mode, setMode] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const { isTauri, invoke } = await import("@tauri-apps/api/core");
      if (isTauri()) setMode(await invoke<string>("get_md_open_mode").catch(() => "ask"));
    })();
  }, []);
  if (mode === null) return null;
  return (
    <Row label={t("ملف Markdown من الويندوز بينفتح بـ")} hint={t("وبكليك يمين على أي ملف Markdown بتلاقي «Rafiq Lite» للتعديل السريع.")}>
      <PickMenu
        label={t("ملف Markdown من الويندوز بينفتح بـ")}
        value={mode}
        options={[
          { value: "ask", label: t("اسألني كل مرة") },
          { value: "lite", label: t("نافذة خفيفة") },
          { value: "full", label: t("رفيق كامل") },
        ]}
        onChange={async (id) => {
          setMode(id);
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("set_md_open_mode", { mode: id }).catch(() => undefined);
        }}
      />
    </Row>
  );
}

/** The language, how big things are, and how wide. */
function LookSection() {
  const layout = useLayout();
  const size = useTextSize();
  return (
    <Section
      title={t("اللغة والشكل")}
      action={
        <button
          type="button"
          className="tap tap-text"
          onClick={() => {
            resetLayout();
            setTextSize("default");
          }}
        >
          {t("رجّع الافتراضي")}
        </button>
      }
    >
      <Row label={t("اللغة")} hint={t("التطبيق بيعيد التحميل لحظة ليطبّق اللغة والاتجاه.")}>
        <Segments label={t("اللغة")} value={locale()} options={LOCALES.map((l) => ({ id: l.id, label: l.name }))} onChange={setLocale} />
      </Row>
      <Row label={t("حجم النص")} hint={t("بيكبّر النص والواجهة سوا. أو استخدم Ctrl مع + و −، وCtrl مع 0 بيرجّعه.")}>
        <Segments label={t("حجم النص")} value={size} options={TEXT_SIZES.map((id) => ({ id, label: TEXT_SIZE_LABELS[id] }))} onChange={setTextSize} />
      </Row>
      <Row label={t("عرض المحادثة")} hint={t("قدّيش بدك يكون عرض النص والرد بصفحة المحادثة.")}>
        <Segments label={t("عرض المحادثة")} value={layout.reading} options={(Object.keys(READING_LABELS) as ReadingWidth[]).map((id) => ({ id, label: READING_LABELS[id] }))} onChange={(reading) => setLayout({ reading })} />
      </Row>
      <SliderRow
        label={t("عرض قائمة المحادثات")}
        hint={t("أو اسحب الحد بين الأعمدة مباشرة (دبل كليك بيرجّعه للافتراضي).")}
        value={layout.list}
        min={LIST_MIN}
        max={LIST_MAX}
        step={4}
        unit="px"
        live
        onCommit={(list) => setLayout({ list })}
      />
      <ToggleRow
        label={t("أخفِ قائمة المحادثات")}
        hint={t("بتقدر تفتحها وقت ما بدك من زر «المحادثات» فوق.")}
        checked={layout.listHidden}
        onChange={(listHidden) => setLayout({ listHidden })}
      />
      <ToggleRow
        label={t("الكرة الأرضية بالخلفية")}
        hint={t("كرة بتلف على مهل ورا الصفحات، ومدن المنطقة عم تنبض عليها. بتوقف لما النافذة مخفية.")}
        checked={layout.globe}
        onChange={(globe) => setLayout({ globe })}
      />
    </Section>
  );
}

type TabId = "general" | "background" | "voice" | "files" | "accounts" | "agent" | "permissions" | "memory" | "web" | "motion" | "mcp" | "usage" | "logs";

/** The side list, by what each is about; what's inside is in the tip. */
const GROUPS: { name: string; tabs: { id: TabId; label: string; hint: string; Icon: typeof SettingsIcon }[] }[] = [
  {
    name: t("التطبيق"),
    tabs: [
      { id: "general", label: t("عام"), hint: t("اللغة، حجم النص، وعرض الصفحات"), Icon: SettingsIcon },
      { id: "background", label: t("التشغيل والاختصارات"), hint: t("الشغل بالخلفية، السؤال السريع، وسؤال الشاشة"), Icon: LaptopIcon },
      { id: "voice", label: t("الصوت والراديو"), hint: t("مين بيقرأ ومين بيسمع، وراديو الصبح"), Icon: VolumeIcon },
      { id: "files", label: t("الملفات والنسخ"), hint: t("مكان الملفات، البحث فيها، والنسخة الاحتياطية"), Icon: FileIcon },
    ],
  },
  {
    name: t("كيف بيشتغل رفيق"),
    tabs: [
      { id: "permissions", label: t("الصلاحيات"), hint: t("شو بيعمله لحاله وشو بيستأذن عليه"), Icon: ShieldIcon },
      { id: "agent", label: t("المهام والنماذج"), hint: t("موديل المهام، التوازي، نسخة git، حدود المزوّد"), Icon: TasksIcon },
      { id: "memory", label: t("الذاكرة"), hint: t("اللي بيتذكّره رفيق بين المحادثات"), Icon: PinIcon },
      { id: "web", label: t("الويب والمتصفح"), hint: t("مزوّد البحث ومفتاحه، ونافذة المتصفح"), Icon: GlobeIcon },
      { id: "motion", label: t("الفيديو"), hint: t("هوية الفيديوهات، الصوت، المفاتيح، FFmpeg"), Icon: MovieIcon },
    ],
  },
  {
    name: t("الحسابات والتكلفة"),
    tabs: [
      { id: "accounts", label: t("الحسابات"), hint: t("تسجيل الدخول لمزوّدي النماذج"), Icon: LinkIcon },
      { id: "mcp", label: "MCP", hint: t("اربط GitHub وNotion وقواعد بياناتك"), Icon: PlugIcon },
      { id: "usage", label: t("التكلفة"), hint: t("الصرف اليومي والشهري وحدوده"), Icon: WalletIcon },
      { id: "logs", label: t("السجلات"), hint: t("شو كتب رفيق وخوادم MCP — لما شي ما يشتغل"), Icon: TerminalIcon },
    ],
  },
];
const TABS = GROUPS.flatMap((g) => g.tabs);

export function SettingsPage() {
  const { data: settings, error, refresh } = useCell(settingsCell);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  usePageMenu(() => [{ id: "reset-layout", label: t("رجّع الشكل للافتراضي"), onSelect: resetLayout }]);

  // Which section is open lives in the URL (?tab=…), so «/ذاكرة» from a chat — and the
  // back button — land where the user expects.
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const wanted = params.get("tab") ?? (hash === "#memory" ? "memory" : null);
  const tab: TabId = TABS.some((x) => x.id === wanted) ? (wanted as TabId) : "general";
  const ready = Boolean(settings);
  // On a narrow window the parts are one line that slides: the open one is in view.
  useEffect(() => {
    document.getElementById(`set-tab-${tab}`)?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [tab, ready]);
  const setTab = (id: TabId) => setParams(id === "general" ? {} : { tab: id }, { replace: true });

  // Optimistic, but honest: the bar runs until the backend has it, then a quiet «انحفظ».
  function persist(next: AppSettings) {
    settingsCell.set(next);
    setSaving(true);
    updateSettings(next)
      .then(() => setSavedAt(Date.now()))
      .catch((e) => {
        notifyFailed(t("ما قدرت أحفظ الإعدادات"), e);
        void refresh();
      })
      .finally(() => setSaving(false));
  }

  return (
    <div className="home">
      <ActionProgress active={saving} className="fixed inset-x-0 top-0" />
      <PageTop title={t("الإعدادات.")} line={t("كل شي على كيفك")} person="settings" />
      <div className="set-wrap">
        <div className="page-panel set-panel">
          <div ref={roving} className="set-nav" role="tablist" aria-label={t("أقسام الإعدادات")}>
            {GROUPS.map((group) => [
              <p key={group.name} role="presentation">
                {group.name}
              </p>,
              ...group.tabs.map(({ id, label, hint, Icon }) => (
                <button key={id} type="button" role="tab" id={`set-tab-${id}`} aria-controls="set-body" aria-selected={id === tab} title={hint} onClick={() => setTab(id)}>
                  <Icon />
                  {label}
                </button>
              )),
            ])}
            <SavedNote at={savedAt} />
          </div>
          <div key={tab} id="set-body" className="set-body" role="tabpanel" aria-labelledby={`set-tab-${tab}`}>
            {settings ? (
              <Open tab={tab} settings={settings} persist={persist} />
            ) : error ? (
              <LoadFailed className="mt-4" text={t("ما قدرت أحمّل الإعدادات.")} error={error} onRetry={() => void refresh()} />
            ) : (
              <div className="flex flex-col gap-3 pt-6">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="shimmer h-12 rounded-[10px]" />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Open({ tab, settings, persist }: { tab: TabId; settings: AppSettings; persist: (next: AppSettings) => void }) {
  const both = { settings, persist };
  switch (tab) {
    case "general":
      return <LookSection />;
    case "background":
      return <BackgroundSettings {...both} />;
    case "voice":
      return (
        <>
          <VoiceSettings {...both} />
          <AmbientSettings {...both} />
        </>
      );
    case "files":
      return (
        <>
          <StorageSection />
          <FileSearchSettings {...both} />
          <BackupSection />
        </>
      );
    case "accounts":
      return <ConnectedAccountsSection />;
    case "agent":
      return (
        <>
          <TasksSettings {...both} />
          <EditorSettings />
        </>
      );
    case "memory":
      return (
        <>
          <MemorySettings {...both} />
          <KnowledgeSettings {...both} />
        </>
      );
    case "web":
      return <WebSettings {...both} />;
    case "motion":
      return <MotionSettings {...both} />;
    case "mcp":
      return <McpSettings />;
    case "usage":
      return (
        <>
          <UsageSettings {...both} />
          <SavingsSettings {...both} />
        </>
      );
    case "logs":
      return <LogsSettings />;
    case "permissions":
      return <Permissions {...both} />;
  }
}

function Permissions({ settings, persist }: { settings: AppSettings; persist: (next: AppSettings) => void }) {
  const setPermission = (key: PermissionKey, mode: PermissionMode) => persist({ ...settings, permissions: { ...settings.permissions, [key]: mode } });
  return (
    <>
      <Section title={t("شو بيعمله لحاله")}>
        {PERMISSION_ROWS.map((row) => (
          <Row key={row.key} label={row.label} hint={row.hint}>
            <PickMenu
              className="set-mode"
              label={row.label}
              value={settings.permissions[row.key]}
              disabled={row.key === "desktop_control" && !settings.desktop_control_enabled}
              options={(["ask", "auto", "deny"] as PermissionMode[]).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
              onChange={(mode) => setPermission(row.key, mode)}
            />
          </Row>
        ))}
        <ToggleRow
          tone="danger"
          label={t("تفعيل التحكم الكامل بسطح المكتب")}
          hint={t("يسمح لرفيق يحرّك الفأرة ويكتب على أي تطبيق مفتوح، مو بس داخل التطبيق. خليه مطفي إلا إذا كنت متأكد إنك بتحتاجه.")}
          checked={settings.desktop_control_enabled}
          onChange={(desktop_control_enabled) => persist({ ...settings, desktop_control_enabled })}
        />
      </Section>
      <SmartApprovalSettings settings={settings} persist={persist} />
      <SandboxSettings settings={settings} persist={persist} />
    </>
  );
}

/** A quiet confirmation that fades in after each save and out a moment later. */
function SavedNote({ at }: { at: number | null }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!at) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 1600);
    return () => clearTimeout(timer);
  }, [at]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.span role="status" className="set-saved" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
          <DrawnCheck className="h-3.5 w-3.5" />
          {t("انحفظ")}
        </motion.span>
      )}
    </AnimatePresence>
  );
}
