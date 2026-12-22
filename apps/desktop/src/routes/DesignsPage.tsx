/**
 * The designs: one box that starts one from a few words (or from an identity and a few
 * questions), and under it every site or app made. The skills the model designs with have a
 * tab of their own.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createDesign, deleteDesign, getDesignPreview } from "../lib/api";
import { useCell } from "../lib/cached";
import { designsCell, inWorkspace, modelsCell, skillsCell } from "../lib/lists";
import { timeAgo } from "../lib/time";
import { notifyFailed } from "../lib/toast";
import type { AgentSkill, DesignSummary, LlmModel } from "../lib/types";
import { useWorkspaces } from "../lib/workspace";
import { AskBox } from "../components/AskBox";
import { BoxTabs } from "../components/BoxTabs";
import { useElementMenu, usePageMenu } from "../components/ContextMenu";
import { FolderMenu } from "../components/FolderMenu";
import { BoardIcon, GlobeIcon, SparkIcon, WandIcon } from "../components/Icons";
import { Ideas } from "../components/Ideas";
import { ModelMenu } from "../components/ModelMenu";
import { ANY_CHAT, launchOrb } from "../components/Orb";
import { PageTop } from "../components/PageTop";
import { SureButton } from "../components/SureButton";
import { LoadFailed } from "../components/ui";
import { Works } from "../components/Works";
import { rememberModel, savedModel } from "../features/chat/constants";
import { DesignThumb } from "../features/design/DesignThumb";
import { InitWizard } from "../features/design/InitWizard";
import { SkillsSection } from "../features/design/SkillsSection";
import { Tile } from "../features/home/Latest";
import { nameOf } from "../features/home/makes";
import { t } from "../i18n";

type Tab = "site" | "board" | "skills";

const NO_MODELS: LlmModel[] = [];
const NO_SKILLS: AgentSkill[] = [];
const STATUS: Record<string, string> = { ready: t("جاهز"), handed_off: t("انبعت للبرمجة") };

// What's written stays while the app is open.
const kept: { text: string; folder: string | null | undefined } = { text: "", folder: undefined };

export function DesignsPage() {
  const navigate = useNavigate();
  const menu = useElementMenu();
  const [params, setParams] = useSearchParams();
  const asked = params.get("type");
  const tab: Tab = asked === "board" || asked === "skills" ? asked : "site";
  const board = tab === "board";
  const { current: workspace, currentId: workspaceId } = useWorkspaces();
  const list = useCell(designsCell);
  const modelsList = useCell(modelsCell);
  const skillsList = useCell(skillsCell);
  const [text, setText] = useState(kept.text);
  const [folder, setFolder] = useState(kept.folder);
  const [modelId, setModelId] = useState("");
  const [busy, setBusy] = useState(false);
  const [wizard, setWizard] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    Object.assign(kept, { text, folder });
  }, [text, folder]);

  const all = useMemo(() => inWorkspace(list.data, workspaceId), [list.data, workspaceId]);
  const sites = useMemo(() => all?.filter((d) => !d.board), [all]);
  const apps = useMemo(() => all?.filter((d) => d.board), [all]);
  const shown = board ? apps : sites;
  const usable = useMemo(() => (modelsList.data ?? NO_MODELS).filter((m) => m.verify_ok !== false), [modelsList.data]);
  const model = [modelId, workspace?.model_id, savedModel()].map((id) => usable.find((m) => m.id === id)).find(Boolean) ?? usable[0];
  const place = folder === undefined ? (workspace?.working_dir ?? null) : folder;

  const setTab = (next: Tab) => setParams(next === "site" ? {} : { type: next }, { replace: true });
  function write(words: string) {
    setText(words);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(words.length, words.length);
    });
  }

  // «New design» from Ctrl+K or the creative hub: the box is it.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    setParams((p) => {
      p.delete("new");
      return p;
    }, { replace: true });
    box.current?.focus();
  }, [wantsNew, setParams]);

  usePageMenu(() => [
    { id: "questions", label: t("ابدأ بهوية وأسئلة"), onSelect: () => setWizard(true), disabled: !model || tab === "skills" },
    { id: "refresh", label: t("حدّث القائمة"), onSelect: () => void list.refresh() },
  ]);

  function opened(id: string) {
    void designsCell.refresh({ anew: true }).catch(() => undefined);
    kept.text = "";
    navigate(`/designs/${id}`);
  }

  async function start() {
    const words = text.trim();
    if (!words || !model || busy) return;
    setBusy(true);
    try {
      const design = await createDesign(model.id, { what: words, ...(board ? { type: "board" } : {}) }, place, nameOf(words), null, workspaceId);
      rememberModel(model.id);
      launchOrb(sendButton.current, ANY_CHAT);
      opened(design.id);
    } catch (e) {
      notifyFailed(t("ما قدرت أبدأ التصميم"), e);
      setBusy(false);
    }
  }

  async function remove(design: DesignSummary) {
    designsCell.set((now) => (now ?? []).filter((d) => d.id !== design.id));
    try {
      await deleteDesign(design.id);
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void list.refresh();
    }
  }

  const copyPage = (design: DesignSummary) =>
    void getDesignPreview(design.id)
      .then((html) => navigator.clipboard.writeText(html ?? ""))
      .catch((e) => notifyFailed(t("ما قدرت أنسخ — حدّد النص وانسخه بإيدك."), e));

  const ask = board ? t("شو التطبيق؟ احكي مين بيستعمله وشو شاشاته") : t("شو الموقع؟ احكي عن المشروع وجوّه");
  const ideas = board ? [t("تطبيق حجز ملاعب"), t("تطبيق توصيل لمطعم"), t("تطبيق عادات يومية")] : [t("صفحة هبوط لمتجر قهوة"), t("لوحة تحكم لمبيعات محل"), t("موقع شخصي لمصوّر")];

  return (
    <div className="home home-slim">
      <PageTop
        title={t("التصاميم.")}
        line={tab === "skills" ? t("الخبرة اللي بيصمّم فيها النموذج") : t("شوفها قبل ما تتبرمج")}
        person={tab === "skills" ? "thinking" : board ? "welcome" : "designs"}
        writing={text.trim().length > 0 && tab !== "skills"}
      >
        <BoxTabs
          tabs={[
            { id: "site", label: t("مواقع"), Icon: GlobeIcon },
            { id: "board", label: t("تطبيقات"), Icon: BoardIcon },
            { id: "skills", label: t("المهارات"), Icon: WandIcon },
          ]}
          value={tab}
          onChange={setTab}
          label={t("التصاميم")}
          controls="designs-tab"
        />
      </PageTop>

      <div id="designs-tab" role="tabpanel" aria-label={tab === "skills" ? t("المهارات") : board ? t("تطبيقات") : t("مواقع")}>
        {tab === "skills" ? (
          skillsList.error && !skillsList.data ? (
            <LoadFailed className="mt-3" text={t("ما قدرت أحمّل المهارات.")} error={skillsList.error} onRetry={() => void skillsList.refresh()} />
          ) : (
            <SkillsSection skills={skillsList.data ?? NO_SKILLS} onChange={() => void skillsList.refresh()} />
          )
        ) : (
          <>
            <AskBox
              ref={box}
              className="home-box"
              first={!board}
              value={text}
              onChange={setText}
              label={ask}
              placeholder={ask}
              rows={2}
              autoFocus
              onSend={() => void start()}
              sendLabel={t("ابدأ التصميم")}
              sendTitle={model ? t("ابدأ التصميم") : t("أضف نموذج شغّال أولاً")}
              canSend={Boolean(model) && !busy}
              sendRef={sendButton}
              tools={
                <>
                  <ModelMenu models={usable} value={model?.id ?? ""} onChange={setModelId} empty={t("أضف نموذج شغّال أولاً")} />
                  <FolderMenu value={place} onChange={setFolder} />
                  <button type="button" className="tap tap-text" onClick={() => setWizard(true)} disabled={!model} title={t("ابنِ ألوانك وخطوطك، وجاوب عن المشروع قبل ما يبدأ")}>
                    <SparkIcon className="h-4 w-4" />
                    {t("هوية وأسئلة")}
                  </button>
                </>
              }
            />
            {modelsList.error && !modelsList.data && <LoadFailed className="mt-4" text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />}
            <section className="mt-8">
              <Works
                title={board ? t("تطبيقاتك") : t("مواقعك")}
                items={shown}
                scope={tab}
                error={list.error}
                failed={t("ما قدرت أجيب التصاميم")}
                retry={() => void list.refresh()}
                onMenu={(design) =>
                  menu(() => [
                      { id: "open", label: t("افتح التصميم"), onSelect: () => navigate(`/designs/${design.id}`) },
                      { id: "copy-html", label: t("انسخ كود الواجهة"), disabled: !design.has_preview, onSelect: () => copyPage(design) },
                      { id: "delete", label: t("احذف التصميم"), onSelect: () => void remove(design), danger: true },
                    ])
                }
                empty={<Ideas ideas={ideas} Icon={board ? BoardIcon : GlobeIcon} onPick={(i) => write(`${ideas[i]} `)} />}
              >
                {(design) => (
                  <>
                    <Tile open={() => navigate(`/designs/${design.id}`)} name={design.title} sub={[STATUS[design.status], timeAgo(design.updated_at)].filter(Boolean).join(" · ")} pic={<DesignThumb design={design} className="tile-pic" />} />
                    <SureButton label={t("احذف التصميم")} onSure={() => void remove(design)} className="tap tap-m tile-act" />
                  </>
                )}
              </Works>
            </section>
          </>
        )}
      </div>

      <InitWizard open={wizard} board={board} words={text} models={usable} modelId={model?.id ?? ""} folder={place} onClose={() => setWizard(false)} onDone={opened} />
    </div>
  );
}
