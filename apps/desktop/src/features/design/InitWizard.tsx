/** The longer way into a design: its identity first (the user's, not the model's), then a few
 *  questions about the product. What's left empty the model assumes, and says so. */

import { useEffect, useState } from "react";
import { createDesign, initQuestions } from "../../lib/api";
import { fieldDir } from "../../lib/bidi";
import type { DesignIdentity, InitQuestion, LlmModel } from "../../lib/types";
import { useWorkspaces } from "../../lib/workspace";
import { FolderMenu } from "../../components/FolderMenu";
import { ModelMenu } from "../../components/ModelMenu";
import { PageDialog } from "../../components/PageDialog";
import { t } from "../../i18n";
import { IdentityStep } from "./IdentityBuilder";

type Answers = Record<string, string | string[]>;

interface WizardProps {
  board: boolean;
  /** What was already written about it. */
  words: string;
  models: LlmModel[];
  modelId: string;
  folder: string | null;
  onClose: () => void;
  onDone: (id: string) => void;
}

export function InitWizard({ open, ...rest }: WizardProps & { open: boolean }) {
  const [step, setStep] = useState<"identity" | "brief">("identity");
  useEffect(() => {
    if (open) setStep("identity");
  }, [open]);
  return (
    <PageDialog
      open={open}
      onClose={rest.onClose}
      title={step === "identity" ? t("الهوية البصرية") : rest.board ? t("عن التطبيق") : t("عن المشروع")}
      beside={
        <span className="add-steps !mb-0" aria-hidden>
          <i data-on />
          <i data-on={step === "brief"} />
        </span>
      }
      width={step === "identity" ? 1120 : 680}
      tall={step === "identity"}
      flush
    >
      <Steps {...rest} step={step} setStep={setStep} />
    </PageDialog>
  );
}

function Steps({ board, words, models, modelId: first, folder: at, onDone, step, setStep }: WizardProps & { step: "identity" | "brief"; setStep: (step: "identity" | "brief") => void }) {
  const { currentId: workspaceId } = useWorkspaces();
  const [questions, setQuestions] = useState<InitQuestion[]>([]);
  const [answers, setAnswers] = useState<Answers>(words.trim() ? { what: words.trim() } : {});
  const [modelId, setModelId] = useState(first);
  const [folder, setFolder] = useState(at);
  const [identity, setIdentity] = useState<DesignIdentity | null>(null);
  // null = whatever suits the model; the switch below makes it an explicit yes or no.
  const [webSearch, setWebSearch] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    initQuestions(board).then(setQuestions).catch(() => setError(t("ما قدرت أجيب الأسئلة")));
  }, [board]);

  // A model that searches the web itself doesn't get Rafiq's tool unless asked to.
  const ownsSearch = Boolean(models.find((m) => m.id === modelId)?.native_tools?.includes("web_search"));
  const searchOn = webSearch ?? !ownsSearch;
  const missing = questions.filter((q) => q.required && !answers[q.id]?.length);
  const set = (id: string, value: string | string[]) => setAnswers((prev) => ({ ...prev, [id]: value }));

  function pick(q: InitQuestion, option: string) {
    if (q.kind !== "multi") return set(q.id, answers[q.id] === option ? "" : option);
    const now = (answers[q.id] as string[] | undefined) ?? [];
    set(q.id, now.includes(option) ? now.filter((o) => o !== option) : [...now, option]);
  }

  async function start() {
    if (missing.length || !modelId || busy) return;
    setBusy(true);
    setError(null);
    try {
      // an app board says so in its brief: its own questions, its own list, the board view
      const brief = Object.fromEntries(Object.entries({ ...answers, ...(board ? { type: "board" } : {}) }).filter(([, v]) => v.length));
      const design = await createDesign(modelId, brief, folder, undefined, webSearch, workspaceId, identity?.data ?? null);
      onDone(design.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ما قدرت أبدأ التصميم"));
      setBusy(false);
    }
  }

  if (step === "identity") return <IdentityStep workspaceId={workspaceId} models={models} modelId={modelId} selected={identity} onPick={setIdentity} onNext={() => setStep("brief")} />;

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pb-5 pt-2">
        {questions.map((q) => (
          <div key={q.id} role="group" aria-label={q.label}>
            <p className="mb-2 text-sm font-medium">
              {q.label}
              {!q.required && <span className="ms-1.5 text-xs font-normal opacity-60">{t("(اختياري)")}</span>}
            </p>
            {q.kind === "text" ? (
              <input value={(answers[q.id] as string) ?? ""} onChange={(e) => set(q.id, e.currentTarget.value)} placeholder={q.placeholder} aria-label={q.label} className="input w-full" dir={fieldDir(answers[q.id] as string)} />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {q.options?.map((option) => (
                  <button key={option} type="button" className="answer" aria-pressed={q.kind === "multi" ? ((answers[q.id] as string[] | undefined) ?? []).includes(option) : answers[q.id] === option} onClick={() => pick(q, option)}>
                    {option}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {/* The design's chat sends its first message by itself: after that there's no moment to turn it off in time. */}
        <div className="flex items-center justify-between gap-3 border-t pt-4" style={{ borderColor: "var(--color-border)" }}>
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("أداة البحث تبع رفيق")}</p>
            <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {searchOn ? t("النموذج بيقدر يدوّر على الويب بمفتاح البحث تبعك.") : ownsSearch ? t("مطفية — النموذج بيدوّر بأداته هو.") : t("مطفية — النموذج ما رح يدوّر على الويب بهالتصميم.")}
            </p>
          </div>
          <button type="button" role="switch" aria-checked={searchOn} aria-label={t("أداة البحث تبع رفيق")} onClick={() => setWebSearch(!searchOn)} className="sw" />
        </div>
      </div>
      {error && (
        <p className="px-5 pb-2 text-xs" style={{ color: "var(--color-danger)" }} role="alert">
          {error}
        </p>
      )}
      <footer className="flex flex-wrap items-center gap-1 border-t px-4 py-3" style={{ borderColor: "var(--color-border)" }}>
        <button type="button" className="tap tap-text" onClick={() => setStep("identity")} disabled={busy}>
          {t("رجوع")}
        </button>
        <ModelMenu models={models} value={modelId} onChange={setModelId} />
        <FolderMenu value={folder} onChange={setFolder} />
        <span className="flex-1" />
        <button type="button" className="tap tap-text tap-go" title={missing.length ? t("عبّي: {0}", { 0: missing[0].label }) : undefined} disabled={busy || missing.length > 0 || !modelId} onClick={() => void start()}>
          {busy ? t("جارِ البدء…") : t("ابدأ التصميم")}
        </button>
      </footer>
    </>
  );
}
