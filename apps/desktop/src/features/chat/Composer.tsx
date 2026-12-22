/**
 * The message box: text, attachments, the `/ @ #` menus, and the model picker beside the
 * send button. It owns only what you're typing — sending is the page's job.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAutoGrow } from "../../lib/autoGrow";
import { AnimatePresence } from "motion/react";
import { noteMention } from "../../lib/api";
import type { LlmModel, TrackerIssue } from "../../lib/types";
import { isolate, messageDir, stripBidi } from "../../lib/bidi";
import { READING_WIDTHS, useLayout } from "../../lib/layout";
import { TokenText } from "../../components/TokenText";
import { UploadChips, useUploads } from "../../components/Attachments";
import { ClockIcon, FolderIcon, GlobeIcon, HeadphonesIcon, PaperclipIcon, PencilIcon, SlashIcon, XIcon } from "../../components/Icons";
import { COMMANDS, CommandMenu, FileMenu, IssueMenu, readTrigger, replaceTrigger, type CommandDef, type ChatMode } from "../../components/ComposerMenus";
import type { Effort } from "../../components/EffortPicker";
import { ModelMenu } from "../../components/ModelMenu";
import { PlusMenu } from "../../components/PlusMenu";
import { SendButton } from "../../components/SendButton";
import { MicButton } from "./MicButton";
import { SmartRouteChip } from "./SmartRouteChip";
import { launchOrb } from "../../components/Orb";
import { rememberSendOrigin } from "./sendFlight";
import { PlanUsageRing } from "./PlanUsage";
import { ContextRing } from "./ContextRing";
import type { QueuedMessage } from "./session";
import { useUnsent, writeUnsent } from "./unsent";
import { t } from "../../i18n";

export interface ComposerProps {
  /** Whose words these are: each chat has its own unsent text and files (unsent.ts). */
  box: string;
  /** The conversation, for the orb that flies out of the send button. */
  owner: string;
  uploads: ReturnType<typeof useUploads>;
  streaming: boolean;
  /** The chat and its model are known, so a message can go out. */
  ready: boolean;
  /** There is no working model at all: nothing to write to. */
  noModels: boolean;
  /** The models couldn't be read (which isn't the same as having none). */
  modelsFailed: boolean;
  onRetryModels: () => void;
  /** Bumping this puts the cursor at the end of the box. */
  focus: number;
  /** Written while a reply was running; they go out after it. */
  queue: QueuedMessage[];
  /** Takes a message out of the line, back into the box when `edit`. */
  onUnqueue: (id: string, edit: boolean) => void;
  /** Sends the waiting messages now; absent while a reply runs. */
  onSendQueue?: () => void;
  /** The box holds the new wording of an old question. */
  editing: boolean;
  onCancelEdit: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  models: LlmModel[];
  modelId: string;
  onModel: (id: string) => void;
  folder: string | null;
  hasIntegrations: boolean;
  inChat: boolean;
  openModelMenu: number;
  onCommand: (cmd: CommandDef) => void;
  /** Slash commands from installed skills. */
  extraCommands?: CommandDef[];
  /** The screen the chat is on — which commands `/` offers. */
  mode?: ChatMode;
  onIssueMentioned: (issue: TrackerIssue) => void;
  /** This chat's explicit choice for Rafiq's search tool; undefined = decide by the model. */
  webSearch?: boolean;
  /** Absent when there's no chat yet, so there's nothing to save the choice on. */
  onWebSearch?: (on: boolean) => void;
  /** How hard the model thinks: this chat's level, or the default for a new one. */
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  /** How full the model's window is (known after a reply), and how to make room. */
  context?: { used: number; window: number } | null;
  onSummarize?: () => void;
  summarizing?: boolean;
  /** The voice conversation is on; the button turns it on and off. */
  voice?: boolean;
  onVoice?: () => void;
  /** What the reply is waiting for the user to allow, docked over the box. */
  ask?: React.ReactNode;
}

export function Composer({
  box,
  owner,
  uploads,
  streaming,
  ready,
  noModels,
  modelsFailed,
  onRetryModels,
  focus,
  queue,
  onUnqueue,
  onSendQueue,
  editing,
  onCancelEdit,
  onSend,
  onStop,
  models,
  modelId,
  onModel,
  folder,
  hasIntegrations,
  inChat,
  openModelMenu,
  onCommand,
  onIssueMentioned,
  webSearch,
  onWebSearch,
  effort,
  onEffort,
  extraCommands,
  mode = "chat",
  context,
  onSummarize,
  summarizing,
  voice,
  onVoice,
  ask,
}: ComposerProps) {
  const reading = READING_WIDTHS[useLayout().reading];
  const text = useUnsent(box);
  const setText = (next: string) => writeUnsent(box, next);
  const [caret, setCaret] = useState(0);
  // Escape hides the menu for the token you're in, until that token is gone.
  const [dismissed, setDismissed] = useState<{ kind: string; start: number } | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const menuKeys = useRef<((e: React.KeyboardEvent) => boolean) | null>(null);
  // a ChatGPT plan: its usage ring sits beside the model
  const current = models.find((m) => m.id === modelId);
  const planAccount = current?.provider === "chatgpt" ? current.account_id : null;
  const disabled = noModels;
  const hasContent = text.trim().length > 0 || uploads.ready.length > 0;
  // A file that didn't upload would be left out without a word, so it holds the message.
  const canSend = hasContent && ready && !uploads.busy && !uploads.failed.length && !disabled;

  const trigger = readTrigger(text, caret);
  const menuOpen = Boolean(trigger) && !(dismissed?.kind === trigger!.kind && dismissed?.start === trigger!.start);

  // Grows a whole line at a time up to 8 lines, then scrolls; the mirror follows the
  // textarea's scroll position after every re-fit (re-fitting can move it).
  useAutoGrow(ref, text, { minRows: 1, maxRows: 8 }, () => {
    if (mirror.current && ref.current) mirror.current.scrollTop = ref.current.scrollTop;
  });

  // Words put in the box from outside (an old question, a saved prompt): the cursor goes
  // after them.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!focus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
    setCaret(el.value.length);
  }, [focus]);

  function sync(el: HTMLTextAreaElement) {
    const at = el.selectionStart ?? el.value.length;
    if (!readTrigger(el.value, at)) setDismissed(null);
    setText(el.value);
    setCaret(at);
  }

  function insert(insertion: string) {
    if (!trigger) return;
    const next = replaceTrigger(text, trigger.start, caret, insertion);
    setText(next.text);
    setDismissed(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
      setCaret(next.caret);
    });
  }

  function runCommand(cmd: CommandDef) {
    if (cmd.id === "file") return insert("@");
    if (cmd.id === "task") return insert("#");
    // A "prefill" command leaves its opening words in the box for the user to finish.
    if (cmd.kind === "prefill" && cmd.text) return insert(cmd.text);
    insert("");
    if (cmd.id === "attach") return fileInput.current?.click();
    onCommand(cmd);
  }

  // Sent a moment too early (the chat is still opening, a file still on its way): it goes by
  // itself once it can, unless the words or the chat change first.
  const early = useRef<string | null>(null);
  const waitingFor = `${box}\n${text}`;

  function submit() {
    if (!canSend) {
      early.current = hasContent && !disabled && !modelsFailed && !uploads.failed.length ? waitingFor : null;
      return;
    }
    early.current = null;
    if (!streaming) {
      // The working orb rises out of the send button; the words fly up from the box.
      launchOrb(sendButton.current, owner);
      rememberSendOrigin(ref.current);
    }
    // The isolate characters are a display concern — the model never sees them.
    onSend(stripBidi(text));
    setCaret(0);
  }

  useEffect(() => {
    if (early.current === null) return;
    if (early.current !== waitingFor || uploads.failed.length) early.current = null;
    else if (canSend) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- submit is this render's own
  }, [waitingFor, canSend, uploads.failed.length]);

  const sendLabel = streaming ? t("ابعتها بعد هالرد") : t("إرسال");

  // A model that searches the web itself doesn't get Rafiq's tool unless asked to.
  const ownsSearch = Boolean(current?.native_tools?.includes("web_search"));
  const searchOn = webSearch ?? !ownsSearch;

  function openCommands() {
    const next = /(^|\s)$/.test(text) ? `${text}/` : `${text} /`;
    setText(next);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      setCaret(next.length);
    });
  }

  // The side padding shrinks with a narrow panel (a % of its width), up to 1.5rem.
  return (
    <div className="px-[min(1.5rem,4%)] pb-5 pt-2">
      <div className="msg-box @container relative mx-auto w-full" style={{ maxWidth: reading }}>
        <AnimatePresence>
          {menuOpen && trigger?.kind === "/" && (
            <CommandMenu
              key="cmd"
              query={trigger.query}
              available={(cmd) =>
                cmd.needs === "folder" ? Boolean(folder) : cmd.needs === "integration" ? hasIntegrations : cmd.needs === "chat" ? inChat : true
              }
              onPick={runCommand}
              onClose={() => setDismissed({ kind: trigger.kind, start: trigger.start })}
              registerKeyHandler={(h) => (menuKeys.current = h)}
              extra={extraCommands}
              mode={mode}
            />
          )}
          {menuOpen && trigger?.kind === "@" && (
            <FileMenu
              key="file"
              dir={folder}
              query={trigger.query}
              onPick={(file) => insert(`${isolate(`@${file.path}`)} `)}
              onPickNote={(notePath) => insert(`${noteMention(notePath)} `)}
              onClose={() => setDismissed({ kind: trigger.kind, start: trigger.start })}
              registerKeyHandler={(h) => (menuKeys.current = h)}
            />
          )}
          {menuOpen && trigger?.kind === "#" && (
            <IssueMenu
              key="issue"
              query={trigger.query}
              onPick={(issue) => {
                onIssueMentioned(issue);
                insert(`${isolate(`#${issue.key}`)} `);
              }}
              onClose={() => setDismissed({ kind: trigger.kind, start: trigger.start })}
              registerKeyHandler={(h) => (menuKeys.current = h)}
            />
          )}
        </AnimatePresence>
        {ask}
        <Waiting queue={queue} onUnqueue={onUnqueue} onSend={onSendQueue} />
        {editing && (
          <div className="flex items-center gap-2.5 border-b py-1.5 pe-1.5 ps-[15px] text-[13px]" style={{ borderColor: "var(--color-border)", color: "var(--color-ink-muted)" }}>
            <PencilIcon className="h-[15px] w-[15px] shrink-0" />
            <span className="min-w-0 flex-1">{t("عم تعدّل رسالة قديمة. اللي بعدها بينمسح لما تبعت.")}</span>
            <button type="button" onClick={onCancelEdit} className="tap tap-s tap-text" style={{ color: "var(--color-ink)" }}>
              {t("إلغاء")}
            </button>
          </div>
        )}
        <UploadChips items={uploads.items} onRemove={uploads.remove} />
        {uploads.failed.length > 0 && (
          <p className="px-[15px] pt-2 text-xs" style={{ color: "var(--color-danger)" }} role="alert">
            {t("في مرفق ما انرفع. شيله أو ارفعه من جديد لتقدر تبعت.")}
          </p>
        )}
        {modelsFailed && (
          <p className="flex flex-wrap items-center gap-2 px-[15px] pt-2 text-xs" style={{ color: "var(--color-danger)" }} role="alert">
            {t("ما قدرت أحمّل النماذج.")}
            <button type="button" onClick={onRetryModels} className="underline underline-offset-2">
              {t("جرّب كمان مرة")}
            </button>
          </p>
        )}
        <div className="relative">
          {/* Paints the text (with @ملف / #مهمة / الأوامر in the brand colour) behind the
              transparent textarea — the two layers must keep identical metrics. */}
          <div
            ref={mirror}
            aria-hidden
            className="composer-mirror pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap msg-text"
            dir={messageDir(text)}
          >
            <TokenText text={text} />
            {/* A textarea gives a trailing newline its own line; a div doesn't. Without this
                the mirror's last line (and its scroll range) would be one line short. */}
            {"​"}
          </div>
        <textarea
          ref={ref}
          aria-label={t("اكتب رسالتك")}
          value={text}
          onChange={(e) => sync(e.currentTarget)}
          onClick={(e) => sync(e.currentTarget)}
          onKeyUp={(e) => sync(e.currentTarget)}
          onPaste={(e) => {
            // Excel and Word copy a picture of the words along with them: the words win.
            if (!e.clipboardData.files.length || e.clipboardData.getData("text/plain")) return;
            e.preventDefault();
            uploads.add(e.clipboardData.files);
          }}
          onKeyDown={(e) => {
            if (menuOpen && e.key === "Escape") {
              e.preventDefault();
              setDismissed({ kind: trigger!.kind, start: trigger!.start });
              return;
            }
            if (menuOpen && menuKeys.current?.(e)) {
              e.preventDefault();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape" && editing && !streaming) {
              e.preventDefault();
              onCancelEdit();
            }
          }}
          disabled={disabled}
          rows={1}
          placeholder={disabled ? t("أضف نموذج شغّال أولاً") : t("اكتب رسالتك…  /  للأوامر  ·  @ لملف  ·  # لمهمة")}
          title={t("Enter للإرسال · Shift+Enter لسطر جديد")}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
          }}
          className="composer-input msg-text relative"
          dir={messageDir(text)}
        />
        </div>
        <div className="msg-tools">
          <AddMenu
            disabled={disabled}
            onAttach={() => fileInput.current?.click()}
            onFolder={mode === "chat" ? () => onCommand(COMMANDS.find((c) => c.id === "folder")!) : undefined}
            onCommands={openCommands}
            voice={voice}
            onVoice={onVoice}
            search={onWebSearch ? { on: searchOn, own: ownsSearch, set: onWebSearch } : undefined}
          />
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) uploads.add(e.target.files);
              e.target.value = "";
            }}
          />
          <MicButton disabled={disabled} onText={(spoken) => setText(text ? `${text.replace(/\s*$/, "")} ${spoken}` : spoken)} />
          <ModelMenu models={models} value={modelId} onChange={onModel} openSignal={openModelMenu} effort={effort} onEffort={onEffort} />
          <span className="flex-1" />
          <SmartRouteChip />
          {planAccount && <PlanUsageRing accountId={planAccount} refreshKey={streaming} />}
          {context && <ContextRing used={context.used} window={context.window} onSummarize={onSummarize} busy={summarizing || streaming} />}
          {/* One button: it sends, and while a reply runs and nothing is written, it stops it. */}
          <SendButton
            ref={sendButton}
            className="ms-1"
            state={streaming && !hasContent ? "busy" : canSend ? "ready" : "idle"}
            label={streaming && !hasContent ? t("إيقاف") : sendLabel}
            title={streaming && !hasContent ? t("إيقاف (Esc)") : uploads.busy ? t("استنى لتخلص المرفقات") : sendLabel}
            disabled={!(streaming && !hasContent) && (disabled || !hasContent || uploads.failed.length > 0)}
            onClick={() => (streaming && !hasContent ? onStop() : submit())}
          />
        </div>
      </div>
    </div>
  );
}

/** What can go with a message, behind one button. */
function AddMenu({
  disabled,
  onAttach,
  onFolder,
  onCommands,
  voice,
  onVoice,
  search,
}: {
  disabled: boolean;
  onAttach: () => void;
  onFolder?: () => void;
  onCommands: () => void;
  voice?: boolean;
  onVoice?: () => void;
  /** Rafiq's own search tool for this chat. A model that searches the web itself starts with
   *  this off and uses its own; switching it on hands it Rafiq's, which spends the user's key. */
  search?: { on: boolean; own: boolean; set: (on: boolean) => void };
}) {
  const row = "menu-row outline-none";
  const muted = { color: "var(--color-ink-muted)" };

  return (
    <PlusMenu title={t("ملف، مجلد، أوامر، وصوت")} disabled={disabled}>
      {(run) => (
        <>
            <button type="button" role="menuitem" className={row} onClick={run(onAttach)} title={t("أرفق صور أو ملفات (أو اسحبها لهون، أو الصق صورة)")}>
              <PaperclipIcon style={muted} />
              {t("أرفق ملف")}
            </button>
            {onFolder && (
              <button type="button" role="menuitem" className={row} onClick={run(onFolder)}>
                <FolderIcon style={muted} />
                {t("اربط مجلد")}
              </button>
            )}
            <button type="button" role="menuitem" className={row} onClick={run(onCommands)}>
              <SlashIcon style={muted} />
              <span className="flex-1">{t("الأوامر")}</span>
              <span className="num text-xs" style={muted} dir="ltr">
                /
              </span>
            </button>
            {onVoice && (
              <button type="button" role="menuitem" className={row} onClick={run(onVoice)} title={t("محادثة صوتية: احكي، ورفيق بيرد بصوت")}>
                <HeadphonesIcon style={voice ? { color: "var(--color-accent)" } : muted} />
                {voice ? t("خلّص المحادثة الصوتية") : t("محادثة صوتية")}
              </button>
            )}
            {search && (
              <>
                <div className="menu-line" role="separator" />
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={search.on}
                  className={row}
                  onClick={() => search.set(!search.on)}
                  title={search.on ? t("بتستخدم مفتاح البحث تبعك") : search.own ? t("مطفية — الموديل بيدوّر بأداته") : t("مطفية لهالمحادثة")}
                >
                  <GlobeIcon style={muted} />
                  <span className="min-w-0 flex-1 truncate">{t("أداة البحث تبع رفيق")}</span>
                  <span className="sw" aria-hidden />
                </button>
              </>
            )}
        </>
      )}
    </PlusMenu>
  );
}

/** The messages in line behind the reply that's running. */
function Waiting({ queue, onUnqueue, onSend }: { queue: QueuedMessage[]; onUnqueue: (id: string, edit: boolean) => void; onSend?: () => void }) {
  if (!queue.length) return null;
  return (
    <div className="flex items-end gap-2 border-b py-1 pe-1.5 ps-[15px]" style={{ borderColor: "var(--color-border)" }}>
      <ul className="flex max-h-32 min-w-0 flex-1 flex-col overflow-y-auto" aria-label={t("رسائل بالدور")}>
        {queue.map((q) => (
          <li key={q.id} className="appear flex min-h-8 items-center gap-2.5 text-[13.5px]" style={{ color: "var(--color-ink-muted)" }}>
            <ClockIcon className="h-[15px] w-[15px] shrink-0" />
            <span className="min-w-0 flex-1 truncate" dir="auto" style={{ color: "var(--color-ink)" }}>
              {q.text || q.attachments.map((x) => x.name).join(" · ")}
            </span>
            <button type="button" onClick={() => onUnqueue(q.id, true)} className="tap tap-s" aria-label={t("عدّل")} title={t("عدّل")}>
              <PencilIcon className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => onUnqueue(q.id, false)} className="tap tap-s" aria-label={t("إزالة")} title={t("إزالة")}>
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {onSend && (
        <button type="button" onClick={onSend} className="tap tap-s tap-text tap-field mb-0.5 font-medium">
          {t("ابعت اللي بالدور")}
        </button>
      )}
    </div>
  );
}
