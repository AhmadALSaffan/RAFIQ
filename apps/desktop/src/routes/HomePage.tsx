/**
 * Home: one box that starts anything — a chat, a document, a design, a video, a job that runs
 * by itself — and under it the latest of the kind that's chosen.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { createDesign, createMotionProject, listIssues, quietly, saveSchedule } from "../lib/api";
import { cell, useCell } from "../lib/cached";
import { designsCell, integrationsCell, modelsCell, motionCell, schedulesCell } from "../lib/lists";
import { queueChatSend } from "../lib/handoff";
import { folderName, pickFolder, rememberFolder } from "../lib/folders";
import { canReveal } from "../lib/saveFile";
import { listContainer, listItem } from "../lib/motion";
import { upcomingLabel } from "../lib/time";
import { notify, notifyFailed } from "../lib/toast";
import { useWorkspaces } from "../lib/workspace";
import type { LlmModel } from "../lib/types";
import { AskBox } from "../components/AskBox";
import { BoxTabs } from "../components/BoxTabs";
import { DropZone, UploadChips, useUploads } from "../components/Attachments";
import { TypewriterButton } from "../components/easy/typewriter-button";
import type { Effort } from "../components/EffortPicker";
import { ChatIcon, FileIcon, FolderIcon, HeadphonesIcon, ModelsIcon, PaperclipIcon, XIcon } from "../components/Icons";
import { Illustration, type Scene } from "../components/Illustration";
import { ModelMenu } from "../components/ModelMenu";
import { PageScene } from "../components/PageScene";
import { ANY_CHAT, launchOrb } from "../components/Orb";
import { PlusMenu, type PlusItem } from "../components/PlusMenu";
import { Segments } from "../components/Segments";
import { TemplatesDialog } from "../components/TemplatesDialog";
import { LoadFailed } from "../components/ui";
import { RadioCard } from "../features/ambient/RadioCard";
import { rememberEffort, rememberModel, savedEffort, savedModel } from "../features/chat/constants";
import { Latest, MAKE_ICONS } from "../features/home/Latest";
import { Side } from "../features/home/Side";
import { greeting } from "../features/home/today";
import { askFor, docMessage, FIRST_CHOICES, MAKES, nameOf, scheduleFor, secondsIn, type Choices, type Make } from "../features/home/makes";
import { weekdayNames } from "../features/tasks/when";
import { t } from "../i18n";

const NO_MODELS: LlmModel[] = [];
/** Files picked in Home's box, until they're sent. */
const UPLOADS = "home";

// What was chosen and written stays while the app is open: leaving Home for a moment loses nothing.
const kept: { make: Make; text: string; choices: Choices; folder: string | null } = { make: "chat", text: "", choices: FIRST_CHOICES(), folder: null };

/** Who does each kind of work. */
const PEOPLE: Record<Make, Scene> = { chat: "chat", doc: "work", design: "designs", video: "motion", schedule: "schedule" };

function makeName(make: Make): string {
  if (make === "doc") return t("مستند");
  if (make === "design") return t("تصميم");
  if (make === "video") return t("فيديو");
  if (make === "schedule") return t("مهمة مجدولة");
  return t("محادثة");
}

/** Late and due-today issues from the connected trackers: slower than the app, so asked for
 *  quietly and at most once a minute. */
const dueCell = cell(() =>
  quietly(async () => {
    if (!(await integrationsCell.refresh({ maxAge: 1500 })).length) return null;
    const issues = await listIssues("", 100);
    const now = new Date();
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const open = issues.filter((i) => i.due_date && i.status_category !== "done");
    const at = (i: (typeof open)[number]) => new Date(i.due_date as string).getTime();
    return { late: open.filter((i) => at(i) < now.getTime()).length, today: open.filter((i) => at(i) >= now.getTime() && at(i) < endOfDay).length };
  }),
);

/** What a kind asks beside the words: the file, the shape, the hour. */
function ChoicesFor({ make, value, onChange }: { make: Make; value: Choices; onChange: (patch: Partial<Choices>) => void }) {
  if (make === "chat") return null;
  return (
    <div className="home-choices">
      {make === "doc" && (
        <Segments
          label={t("نوع الملف")}
          value={value.doc}
          onChange={(doc) => onChange({ doc })}
          options={[
            { id: "word", label: "Word" },
            { id: "excel", label: "Excel" },
            { id: "slides", label: "PowerPoint" },
          ]}
        />
      )}
      {make === "design" && (
        <Segments
          label={t("شو بدك تصمّم؟")}
          value={value.design}
          onChange={(design) => onChange({ design })}
          options={[
            { id: "site", label: t("موقع") },
            { id: "app", label: t("تطبيق") },
          ]}
        />
      )}
      {make === "video" && (
        <Segments
          label={t("النسبة")}
          value={value.video}
          onChange={(video) => onChange({ video })}
          options={[
            { id: "16:9", label: "16:9", hint: t("عريض 16:9") },
            { id: "9:16", label: "9:16", hint: t("ريل 9:16") },
            { id: "1:1", label: "1:1", hint: t("مربع 1:1") },
          ]}
        />
      )}
      {make === "schedule" && (
        <>
          <Segments
            label={t("متى؟")}
            value={value.every}
            onChange={(every) => onChange({ every })}
            options={[
              { id: "hour", label: t("كل ساعة") },
              { id: "day", label: t("كل يوم") },
              { id: "week", label: t("كل أسبوع") },
            ]}
          />
          {value.every === "week" && (
            <select value={value.weekday} onChange={(e) => onChange({ weekday: Number(e.target.value) })} aria-label={t("أي يوم؟")}>
              {weekdayNames("long").map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {value.every !== "hour" && <input type="time" value={value.at} onChange={(e) => onChange({ at: e.target.value })} aria-label={t("الساعة")} dir="ltr" required />}
        </>
      )}
    </div>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const { current: workspace, currentId: workspaceId } = useWorkspaces();
  const modelsList = useCell(modelsCell);
  const { data: due } = useCell(dueCell, { maxAge: 60_000 });
  const uploads = useUploads(UPLOADS);
  const [make, setMake] = useState<Make>(kept.make);
  const [text, setText] = useState(kept.text);
  const [choices, setChoices] = useState(kept.choices);
  const [folder, setFolder] = useState(kept.folder);
  const [busy, setBusy] = useState(false);
  // Each saved job makes whoever's behind the box hop.
  const [cheer, setCheer] = useState(0);
  // The last model the user chatted with, until they pick another one here.
  const [modelId, setModelId] = useState<string>(() => savedModel() ?? "");
  const [effort, setEffort] = useState<Effort>(savedEffort);
  const box = useRef<HTMLTextAreaElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const files = useRef<HTMLInputElement>(null);
  // Ready-made documents (also opened from Ctrl+K with ?templates=1).
  const [params, setParams] = useSearchParams();
  const templatesOpen = params.get("templates") === "1";
  const showTemplates = useRef((on: boolean) => setParams(on ? { templates: "1" } : {}, { replace: true }));
  useLayoutEffect(() => {
    showTemplates.current = (on) => setParams(on ? { templates: "1" } : {}, { replace: true });
  });

  useEffect(() => {
    Object.assign(kept, { make, text, choices, folder });
  }, [make, text, choices, folder]);

  const fill = useCallback((words: string) => {
    setText(`${words} `);
    requestAnimationFrame(() => {
      const el = box.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);
  const openTemplates = useCallback(() => showTemplates.current(true), []);
  const closeTemplates = useCallback(() => showTemplates.current(false), []);

  const models = modelsList.data ?? null;
  // A first run: no model yet, so nothing below can work — show the way in instead.
  if (models !== null && models.length === 0) return <FirstRun onModels={() => navigate("/models")} onChat={() => navigate("/chat")} />;

  const usable = (models ?? NO_MODELS).filter((m) => m.verify_ok !== false);
  // As a new chat does: the first that works, until one is picked.
  const chosen = usable.find((m) => m.id === modelId) ?? usable[0] ?? null;
  // Files go with a message; a design, a video and a job take only words.
  const takesFiles = make === "chat" || make === "doc";
  const takesFolder = make !== "video" && canReveal();
  const place = takesFolder ? folder : null;

  /** Everything's on its way: the box is empty for the next thing. */
  function clear() {
    kept.text = "";
    kept.folder = null;
    setText("");
    setFolder(null);
  }

  function talk(message: string) {
    if (!chosen) return;
    rememberModel(chosen.id);
    launchOrb(sendButton.current, ANY_CHAT);
    queueChatSend(message, chosen.id, place, takesFiles ? uploads.ready : []);
    uploads.clear();
    clear();
    navigate("/chat");
  }

  async function start() {
    const words = text.trim();
    if (!words || !chosen || busy) return;
    if (make === "chat") return talk(words);
    if (make === "doc") return talk(docMessage(choices.doc, words));
    setBusy(true);
    try {
      if (make === "schedule") {
        const saved = await saveSchedule(scheduleFor(words, chosen.id, place, choices));
        schedulesCell.set((list) => [saved, ...(list ?? []).filter((s) => s.id !== saved.id)]);
        clear();
        setCheer((n) => n + 1);
        notify({ type: "success", title: t("انحفظت، ورح تشتغل لحالها"), description: saved.next_run_at ? upcomingLabel(saved.next_run_at) : undefined });
        return;
      }
      if (make === "design") {
        const brief = { what: words, ...(choices.design === "app" ? { type: "board" } : {}) };
        const design = await createDesign(chosen.id, brief, place ?? workspace?.working_dir ?? null, nameOf(words), null, workspaceId);
        void designsCell.refresh({ anew: true }).catch(() => undefined);
        launchOrb(sendButton.current, ANY_CHAT);
        clear();
        navigate(`/designs/${design.id}`);
        return;
      }
      const project = await createMotionProject({ model_id: chosen.id, title: nameOf(words), aspect: choices.video, fps: 30, duration: secondsIn(words), brand: null, workspace_id: workspaceId });
      try {
        sessionStorage.setItem(`rafiq-motion-kickoff:${project.id}`, words);
      } catch {
        // the words just won't be sent for you
      }
      void motionCell.refresh({ anew: true }).catch(() => undefined);
      launchOrb(sendButton.current, ANY_CHAT);
      clear();
      navigate(`/motion/${project.id}`);
    } catch (e) {
      notifyFailed(t("ما قدرت أبدأ"), e);
    } finally {
      setBusy(false);
    }
  }

  const icon = (Icon: ComponentType<{ style?: React.CSSProperties }>) => <Icon style={{ color: "var(--color-ink-muted)" }} />;
  const extras: PlusItem[] = [
    ...(takesFiles ? [{ id: "file", label: t("أرفق ملف"), icon: icon(PaperclipIcon), title: t("أرفق صور أو ملفات (أو اسحبها لهون، أو الصق صورة)"), run: () => files.current?.click() }] : []),
    ...(takesFolder
      ? [
          {
            id: "folder",
            label: t("اربط مجلد"),
            icon: icon(FolderIcon),
            run: () =>
              void pickFolder(folder ?? undefined).then((picked) => {
                if (!picked) return;
                rememberFolder(picked);
                setFolder(picked);
              }),
          },
        ]
      : []),
    ...(takesFiles ? [{ id: "templates", label: t("قوالب جاهزة"), icon: icon(FileIcon), run: openTemplates }] : []),
    ...(make === "chat" ? [{ id: "voice", label: t("محادثة صوتية"), icon: icon(HeadphonesIcon), title: t("محادثة صوتية: احكي، ورفيق بيرد بصوت"), run: () => navigate("/chat?voice=1") }] : []),
  ];
  const waiting = takesFiles && uploads.busy;
  const late = due ? [due.late > 0 && t("{0} مهمة متأخرة", { 0: due.late }), due.today > 0 && t("{0} مستحقة اليوم", { 0: due.today })].filter(Boolean).join(" · ") : "";

  return (
    <div className="home">
      <div className="home-top">
        <PageScene person={PEOPLE[make]} writing={text.trim().length > 0} cheer={cheer} />
        <h1 className="home-title">
          {greeting()}
          <br />
          <span style={{ color: "var(--color-ink-muted)" }}>{t("شو بدك تعمل؟")}</span>
        </h1>
        {late && (
          <button type="button" onClick={() => navigate("/work")} className="tap tap-text -ms-2 mt-1" title={t("افتح شغلي")}>
            <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: due?.late ? "var(--color-danger)" : "var(--color-accent)" }} />
            {late}
          </button>
        )}
        <BoxTabs tabs={MAKES.map((id) => ({ id, label: makeName(id), Icon: MAKE_ICONS[id] }))} value={make} onChange={setMake} label={t("شو بدك تعمل؟")} controls="home-make" />
      </div>

      {!models && modelsList.error && <LoadFailed className="my-4" text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />}

      <div id="home-make" role="tabpanel" aria-label={makeName(make)}>
        <DropZone onFiles={(list) => takesFiles && uploads.add(list)}>
          <AskBox
            ref={box}
            className="home-box"
            first={make === "chat"}
            value={text}
            onChange={setText}
            label={askFor(make)}
            placeholder={askFor(make)}
            rows={2}
            autoFocus
            onSend={() => void start()}
            sendLabel={t("ابدأ")}
            sendTitle={!chosen ? t("اختار نموذج أول") : waiting ? t("استنى لتخلص المرفقات") : t("ابدأ")}
            canSend={Boolean(chosen) && !busy && !waiting && !(takesFiles && uploads.failed.length)}
            sendRef={sendButton}
            onPaste={(e) => {
              // Excel and Word copy a picture of the words along with them: the words win.
              if (!takesFiles || !e.clipboardData.files.length || e.clipboardData.getData("text/plain")) return;
              e.preventDefault();
              uploads.add(e.clipboardData.files);
            }}
            above={
              <>
                {takesFiles && uploads.items.length > 0 && (
                  <div className="px-2 pt-2">
                    <UploadChips items={uploads.items} onRemove={uploads.remove} />
                  </div>
                )}
                {place && (
                  <div className="flex px-2 pt-2">
                    <button type="button" className="tap tap-s tap-text tap-field" onClick={() => setFolder(null)} title={place} aria-label={`${t("شيل المجلد")}: ${folderName(place)}`}>
                      <FolderIcon className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                      <span className="truncate" dir="auto">
                        {folderName(place)}
                      </span>
                      <XIcon className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  </div>
                )}
              </>
            }
            tools={
              <>
                {extras.length > 0 && <PlusMenu title={t("إضافة")} items={extras} />}
                <ModelMenu
                  models={usable}
                  value={chosen?.id ?? ""}
                  onChange={setModelId}
                  empty={t("أضف نموذج شغّال أولاً")}
                  effort={make === "chat" || make === "doc" ? effort : undefined}
                  onEffort={(e) => {
                    setEffort(e);
                    rememberEffort(e);
                  }}
                />
                <ChoicesFor make={make} value={choices} onChange={(patch) => setChoices((c) => ({ ...c, ...patch }))} />
                {!chosen && models && text.trim() && (
                  <span className="text-xs" style={{ color: "var(--color-pending)" }}>
                    {t("اختار نموذج أول")}
                  </span>
                )}
              </>
            }
          />
        </DropZone>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          aria-hidden
          onChange={(e) => {
            if (e.target.files?.length) uploads.add(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="@container">
          <div className="home-cols">
            <Latest make={make} design={choices.design} workspaceId={workspaceId} onIdea={fill} onTemplates={openTemplates} />
            <Side workspaceId={workspaceId} />
          </div>
        </div>
      </div>

      <div className="mt-8 empty:hidden">
        <RadioCard />
      </div>

      <TemplatesDialog
        open={templatesOpen}
        onClose={closeTemplates}
        onStart={(prompt) => {
          if (chosen) return talk(prompt);
          closeTemplates();
          setMake("chat");
          setText(prompt);
        }}
      />
    </div>
  );
}

/** The first screen of a fresh install: the orange welcome, then three steps (the first one inverted). */
function FirstRun({ onModels, onChat }: { onModels: () => void; onChat: () => void }) {
  const steps = [
    { n: "01", title: t("أضف نموذج"), text: t("اختار المزوّد وحط مفتاحك، أو اربط حسابك."), Icon: ModelsIcon, action: onModels, primary: true },
    { n: "02", title: t("اختار مجلد (اختياري)"), text: t("رفيق بيقرأ ويعدّل ملفاته بإذنك."), Icon: FolderIcon, action: onChat, primary: false },
    { n: "03", title: t("ابعت أول رسالة"), text: t("اسأل، أو ابعت خطة ورفيق بيقسمها لمهام."), Icon: ChatIcon, action: onChat, primary: false },
  ];
  return (
    <motion.div variants={listContainer} initial="hidden" animate="show" className="mx-auto flex max-w-4xl flex-col gap-2 p-3 lg:p-4">
      <motion.div
        variants={listItem}
        className="relative flex min-h-64 flex-col justify-end overflow-hidden rounded-2xl p-6"
        style={{ background: "linear-gradient(135deg, #f0a35e 0%, var(--color-accent) 55%, #c96a1f 100%)", color: "#1f1306" }}
      >
        <Illustration scene="welcome" size={240} className="absolute -top-2 end-2 opacity-95 sm:end-8" />
        <p className="relative text-[12px]">( {t("أهلاً")} )</p>
        <h1 className="relative mt-1 max-w-md text-[34px] font-extrabold leading-[1.15]">{t("رفيق جاهز يشتغل معك.")}</h1>
        <p className="relative mt-2 max-w-sm text-sm" style={{ opacity: 0.8 }}>
          {t("تلات خطوات وبتكون عم تحكي معه.")}
        </p>
        <div className="relative mt-4">
          <TypewriterButton onClick={onModels}>{t("أضف أول نموذج")}</TypewriterButton>
        </div>
      </motion.div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {steps.map((step) => (
          <motion.button
            key={step.n}
            variants={listItem}
            whileHover={{ y: -2 }}
            onClick={step.action}
            className="flex flex-col items-start gap-3 rounded-2xl p-4 text-start"
            style={{ background: step.primary ? "var(--color-inverse)" : "var(--color-surface)", color: step.primary ? "var(--color-on-inverse)" : undefined }}
          >
            <span className="flex w-full items-center justify-between">
              <span className="num text-[11px] opacity-60">{step.n}</span>
              <step.Icon className="h-5 w-5" />
            </span>
            <span className="text-[15px] font-bold" style={{ fontFamily: "var(--font-display)" }}>
              {step.title}
            </span>
            <span className="text-xs leading-relaxed opacity-70">{step.text}</span>
          </motion.button>
        ))}
      </div>
    </motion.div>
  );
}
