/**
 * The box a task starts from: what to do, and beside it how it should start — now, at an
 * hour, or when something happens. A schedule is changed in the same box.
 */

import { useRef, useState, type Ref } from "react";
import { createTask, saveSchedule, saveTemplate } from "../../lib/api";
import { pickFolder, recentFolders, rememberFolder } from "../../lib/folders";
import { schedulesCell, tasksCell } from "../../lib/lists";
import { canReveal } from "../../lib/saveFile";
import { upcomingLabel } from "../../lib/time";
import { notify, notifyFailed } from "../../lib/toast";
import type { ClipFilter, LlmModel, TaskMode } from "../../lib/types";
import { fillPrompt, variablesOf } from "../../lib/variables";
import { useWorkspaces } from "../../lib/workspace";
import { AskBox } from "../../components/AskBox";
import { DropZone, UploadChips, useUploads } from "../../components/Attachments";
import { FolderMenu } from "../../components/FolderMenu";
import { FileIcon, FolderIcon, PaperclipIcon, PencilIcon, PinIcon, XIcon } from "../../components/Icons";
import { ModelMenu } from "../../components/ModelMenu";
import { PlusMenu, type PlusItem } from "../../components/PlusMenu";
import { Segments } from "../../components/Segments";
import { savedModel } from "../chat/constants";
import { nameOf } from "../home/makes";
import { missing, scheduleOf, watched, type TaskDraft, type When } from "./draft";
import { TemplateVariables } from "./templateVariables";
import { clipFilterLabel, weekdayNames } from "./when";
import { t } from "../../i18n";

const MODES: { id: TaskMode; label: string; hint: string }[] = [
  { id: "auto", label: t("مباشرة"), hint: t("بيشتغل وبيسألك بس حسب سياسة الصلاحيات.") },
  { id: "plan", label: t("خطة أول"), hint: t("بيكتب خطة وبيستنى موافقتك قبل ما يلمس شي.") },
  { id: "step", label: t("خطوة خطوة"), hint: t("كل كتابة أو أمر بيستنى موافقتك، مهما كانت الصلاحيات.") },
];

function askFor(when: When): string {
  if (when === "time") return t("شو أعمل لحالي؟ مثلاً: لخّصلي أهم الأخبار");
  if (when === "event") return t("شو أعمل لما يصير؟ مثلاً: رتّب الملف بمكانه");
  return t("شو بدك رفيق يعمل؟");
}

export function TaskBox({
  models,
  draft,
  patch,
  onSent,
  onCancel,
  onTemplates,
  ref,
}: {
  /** The ones that work. */
  models: LlmModel[];
  draft: TaskDraft;
  patch: (change: Partial<TaskDraft>) => void;
  /** It's on its way: the box is for the next one. */
  onSent: () => void;
  /** Leaves the schedule being changed as it was. */
  onCancel: () => void;
  onTemplates: () => void;
  ref: Ref<HTMLTextAreaElement>;
}) {
  const { current: workspace, currentId: workspaceId } = useWorkspaces();
  const uploads = useUploads("tasks");
  const files = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});

  const now = draft.when === "now";
  const model = [draft.modelId, workspace?.model_id, savedModel()].map((id) => models.find((m) => m.id === id)).find(Boolean) ?? models[0];
  // A task works in the workspace's folder, or the last one used; a schedule in none, until one is picked.
  const folder = draft.folder !== undefined ? draft.folder : now ? (workspace?.working_dir ?? recentFolders()[0] ?? null) : null;
  // `{{blanks}}` from a template (or typed by hand), filled in before the task starts.
  const blanks = now ? variablesOf(draft.text, draft.title) : [];
  const unfilled = blanks.filter((name) => !values[name]?.trim());
  const why = !model
    ? t("أضف نموذج شغّال أولاً")
    : now && uploads.busy
      ? t("استنى لتخلص المرفقات")
      : unfilled.length
        ? t("عبّي: {0}", { 0: unfilled.map((n) => `{{${n}}}`).join(" · ") })
        : missing(draft);
  const named = naming || Boolean(draft.title) || Boolean(draft.editing);

  async function send() {
    if (!model || !draft.text.trim() || why || busy) return;
    setBusy(true);
    try {
      if (now) {
        const prompt = fillPrompt(draft.text, values);
        const task = await createTask({
          title: fillPrompt(draft.title, values).trim() || nameOf(prompt),
          prompt,
          modelId: model.id,
          workingDir: folder ?? undefined,
          attachmentIds: uploads.ready.map((a) => a.id),
          mode: draft.mode,
          workspaceId,
        });
        if (folder) rememberFolder(folder);
        uploads.clear();
        setValues({});
        tasksCell.set((list) => [task, ...(list ?? []).filter((x) => x.id !== task.id)]);
      } else {
        const saved = await saveSchedule(scheduleOf(draft, model.id, folder), draft.editing?.id);
        schedulesCell.set((list) => (draft.editing ? (list ?? []).map((s) => (s.id === saved.id ? saved : s)) : [saved, ...(list ?? []).filter((s) => s.id !== saved.id)]));
        notify({ type: "success", title: draft.editing ? t("انحفظ التعديل") : t("انحفظت، ورح تشتغل لحالها"), description: saved.next_run_at && saved.enabled ? upcomingLabel(saved.next_run_at) : undefined });
      }
      setNaming(false);
      onSent();
    } catch (e) {
      notifyFailed(now ? t("ما قدرت أبدأ") : t("ما قدرت أحفظها"), e);
    } finally {
      setBusy(false);
    }
  }

  async function keepAsTemplate() {
    try {
      await saveTemplate({ name: draft.title.trim() || nameOf(draft.text), prompt: draft.text, model_id: draft.modelId || null, working_dir: folder });
      notify({ type: "success", title: t("انحفظ كقالب") });
    } catch (e) {
      notifyFailed(t("ما قدرت أحفظ القالب"), e);
    }
  }

  const muted = { color: "var(--color-ink-muted)" };
  const extras: PlusItem[] = [
    ...(now ? [{ id: "file", label: t("أرفق ملف"), icon: <PaperclipIcon style={muted} />, title: t("أرفق صور أو ملفات (أو اسحبها لهون، أو الصق صورة)"), run: () => files.current?.click() }] : []),
    ...(named ? [] : [{ id: "name", label: t("سمّيها"), icon: <PencilIcon style={muted} />, run: () => setNaming(true) }]),
    { id: "templates", label: t("القوالب"), icon: <FileIcon style={muted} />, run: onTemplates },
    ...(draft.text.trim() ? [{ id: "keep", label: t("احفظ كقالب"), icon: <PinIcon style={muted} />, run: () => void keepAsTemplate() }] : []),
  ];

  return (
    <DropZone onFiles={(list) => now && uploads.add(list)}>
      <AskBox
        ref={ref}
        className="home-box"
        first={now}
        value={draft.text}
        onChange={(text) => patch({ text })}
        label={askFor(draft.when)}
        placeholder={askFor(draft.when)}
        rows={2}
        autoFocus
        onSend={() => void send()}
        sendLabel={draft.editing ? t("احفظ") : t("ابدأ")}
        sendTitle={why ?? (draft.editing ? t("احفظ") : t("ابدأ"))}
        canSend={!why && !busy && !(now && uploads.failed.length)}
        onPaste={(e) => {
          if (!now || !e.clipboardData.files.length || e.clipboardData.getData("text/plain")) return;
          e.preventDefault();
          uploads.add(e.clipboardData.files);
        }}
        above={
          <>
            {draft.editing && (
              <div className="flex items-center gap-2 px-[15px] pt-2.5 text-[13px]" style={muted}>
                <PencilIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t("عم تعدّل «{0}»", { 0: draft.editing.title })}</span>
                <button type="button" className="tap tap-s" onClick={onCancel} aria-label={t("اترك التعديل")} title={t("اترك التعديل")}>
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {now && uploads.items.length > 0 && (
              <div className="px-2 pt-2">
                <UploadChips items={uploads.items} onRemove={uploads.remove} />
              </div>
            )}
            {named && (
              <input
                value={draft.title}
                onChange={(e) => patch({ title: e.target.value })}
                className="box-title"
                placeholder={t("العنوان (اختياري)")}
                aria-label={t("العنوان (اختياري)")}
                autoFocus={naming}
                dir={draft.title ? "auto" : undefined}
              />
            )}
          </>
        }
        below={
          <>
            {blanks.length > 0 && (
              <div className="px-2 pb-1 pt-2">
                <TemplateVariables names={blanks} folder={folder ?? ""} values={values} onChange={setValues} />
              </div>
            )}
            {draft.when === "time" && draft.time === "weekly" && <Days value={draft.days} onChange={(days) => patch({ days })} />}
            {draft.when === "event" && <Watched draft={draft} patch={patch} />}
          </>
        }
        tools={
          <>
            <PlusMenu title={t("إضافة")} items={extras} />
            <ModelMenu models={models} value={model?.id ?? ""} onChange={(modelId) => patch({ modelId })} empty={t("أضف نموذج شغّال أولاً")} />
            <FolderMenu value={folder} onChange={(picked) => patch({ folder: picked })} />
            <div className="home-choices">
              {now && <Segments label={t("كيف تشتغل؟")} value={draft.mode} onChange={(mode) => patch({ mode })} options={MODES} />}
              {draft.when === "time" && (
                <>
                  <Segments
                    label={t("متى؟")}
                    value={draft.time}
                    onChange={(time) => patch({ time })}
                    options={[
                      { id: "interval", label: t("كل فترة") },
                      { id: "daily", label: t("كل يوم") },
                      { id: "weekly", label: t("أيام محددة") },
                    ]}
                  />
                  {draft.time === "interval" ? (
                    <label className="flex shrink-0 items-center gap-1.5 text-[12.5px]" style={muted}>
                      <input type="number" min={5} className="num w-16" value={draft.minutes || ""} onChange={(e) => patch({ minutes: Number(e.target.value) })} dir="ltr" />
                      {t("دقيقة")}
                    </label>
                  ) : (
                    <input type="time" value={draft.at} onChange={(e) => patch({ at: e.target.value })} aria-label={t("الساعة")} dir="ltr" required />
                  )}
                </>
              )}
              {draft.when === "event" && (
                <Segments
                  label={t("لما يصير شي")}
                  value={draft.event}
                  onChange={(event) => event !== draft.event && patch(watched(event))}
                  options={[
                    { id: "folder", label: t("ملف جديد") },
                    { id: "clipboard", label: t("نص منسوخ") },
                    { id: "app", label: t("برنامج انفتح") },
                  ]}
                />
              )}
            </div>
          </>
        }
      />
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
    </DropZone>
  );
}

function Days({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  return (
    <div className="box-row" role="group" aria-label={t("أي يوم؟")}>
      {weekdayNames().map((name, i) => {
        const on = value.includes(i);
        return (
          <button key={name} type="button" className="tap tap-s tap-text" aria-pressed={on} onClick={() => onChange(on ? value.filter((d) => d !== i) : [...value, i].sort())}>
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** Which folder, which text, which program. */
function Watched({ draft, patch }: { draft: TaskDraft; patch: (change: Partial<TaskDraft>) => void }) {
  if (draft.event === "clipboard")
    return (
      <div className="box-row" title={t("كل نسخة بتبدأ مهمة وبتصرف توكنز — اختار نوع النص بدقة. رفيق بيستنى شوي بين مهمة ومهمة، وما بيبدأ أكتر من 30 بالساعة.")}>
        <Segments label={t("أي نص؟")} value={(draft.filter || "any") as ClipFilter} onChange={(filter) => patch({ filter })} options={(["any", "latin", "arabic", "link"] as ClipFilter[]).map((id) => ({ id, label: clipFilterLabel(id) }))} />
      </div>
    );
  if (draft.event === "app")
    return (
      <div className="box-row">
        <input value={draft.watch} onChange={(e) => patch({ watch: e.target.value })} className="flex-1" dir="ltr" placeholder="excel, chrome, code" aria-label={t("اسم البرنامج")} />
      </div>
    );
  return (
    <div className="box-row" title={t("بس الملفات الجديدة اللي بتنزل بعد ما تحفظ؛ الموجودة ما بتنلمس. رفيق بيستنى الملف يخلص تنزيل.")}>
      <input value={draft.watch} onChange={(e) => patch({ watch: e.target.value })} className="flex-[2]" dir="ltr" placeholder={"C:\\Users\\…\\Downloads"} aria-label={t("المجلد اللي براقبه")} />
      {canReveal() && (
        <button type="button" className="tap tap-s" aria-label={t("اختار…")} title={t("اختار…")} onClick={() => void pickFolder(draft.watch || undefined).then((picked) => picked && patch({ watch: picked }))}>
          <FolderIcon className="h-4 w-4" />
        </button>
      )}
      <input value={draft.filter} onChange={(e) => patch({ filter: e.target.value })} className="flex-1" dir="ltr" placeholder="*.pdf, *.jpg" aria-label={t("أنواع الملفات (اختياري)")} title={t("أنواع الملفات (اختياري)")} />
    </div>
  );
}
