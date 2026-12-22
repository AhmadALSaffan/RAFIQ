/**
 * The videos: one box that starts one from its story, with the shape beside it and the rest
 * in a menu, and under it every one made.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createMotionProject, deleteMotionProject, type MotionProjectSummary, type NewMotionProject } from "../lib/api";
import { useCell } from "../lib/cached";
import { inWorkspace, modelsCell, motionCell } from "../lib/lists";
import { timeAgo } from "../lib/time";
import { notifyFailed } from "../lib/toast";
import type { LlmModel } from "../lib/types";
import { useWorkspaces } from "../lib/workspace";
import { AskBox } from "../components/AskBox";
import { useElementMenu, usePageMenu } from "../components/ContextMenu";
import { MovieIcon, AdjustIcon } from "../components/Icons";
import { Ideas } from "../components/Ideas";
import { ModelMenu } from "../components/ModelMenu";
import { ANY_CHAT, launchOrb } from "../components/Orb";
import { PageTop } from "../components/PageTop";
import { ActionMenu, type PlusItem } from "../components/PlusMenu";
import { Segments } from "../components/Segments";
import { SureButton } from "../components/SureButton";
import { LoadFailed } from "../components/ui";
import { Works } from "../components/Works";
import { rememberModel, savedModel } from "../features/chat/constants";
import { Tile } from "../features/home/Latest";
import { ideasFor, lengthOf, nameOf, secondsIn } from "../features/home/makes";
import { ReelFace } from "../features/motion/ReelFace";
import { t } from "../i18n";

const NO_MODELS: LlmModel[] = [];

const ASPECTS: { id: NewMotionProject["aspect"]; label: string; hint: string }[] = [
  { id: "16:9", label: "16:9", hint: t("عريض 16:9") },
  { id: "9:16", label: "9:16", hint: t("ريل 9:16") },
  { id: "1:1", label: "1:1", hint: t("مربع 1:1") },
  { id: "4:5", label: "4:5", hint: t("بوست 4:5") },
];

const KITS = [
  { id: "", label: t("هوية مساحة العمل") },
  { id: "dark", label: t("داكن") },
  { id: "light", label: t("فاتح") },
  { id: "neon", label: t("نيون") },
  { id: "warm", label: t("دافئ") },
];

interface Draft {
  text: string;
  aspect: NewMotionProject["aspect"];
  fps: number;
  kit: string;
  /** Its length in seconds; empty takes it from the words. */
  length: string;
}
// What's written and picked stays while the app is open.
let kept: Draft = { text: "", aspect: "16:9", fps: 30, kit: "", length: "" };

export function MotionPage() {
  const navigate = useNavigate();
  const menu = useElementMenu();
  const [params, setParams] = useSearchParams();
  const { current: workspace, currentId: workspaceId } = useWorkspaces();
  const list = useCell(motionCell);
  const modelsList = useCell(modelsCell);
  const [draft, setDraft] = useState(kept);
  const [modelId, setModelId] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const patch = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  useLayoutEffect(() => {
    kept = draft;
  }, [draft]);

  const videos = useMemo(() => inWorkspace(list.data, workspaceId), [list.data, workspaceId]);
  const usable = useMemo(() => (modelsList.data ?? NO_MODELS).filter((m) => m.verify_ok !== false), [modelsList.data]);
  const model = [modelId, workspace?.model_id, savedModel()].map((id) => usable.find((m) => m.id === id)).find(Boolean) ?? usable[0];
  const seconds = draft.length ? Math.min(7200, Math.max(1, Number(draft.length) || 1)) : secondsIn(draft.text);

  // «New video» from the creative hub: the box is it.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    setParams({}, { replace: true });
    box.current?.focus();
  }, [wantsNew, setParams]);

  usePageMenu(() => [
    { id: "empty", label: t("ابدأ مشروع فاضي"), onSelect: () => void start(""), disabled: !model },
    { id: "refresh", label: t("حدّث القائمة"), onSelect: () => void list.refresh() },
  ]);

  async function start(words: string) {
    if (!model || busy) return;
    setBusy(true);
    try {
      const project = await createMotionProject({ model_id: model.id, title: words ? nameOf(words) : undefined, aspect: draft.aspect, fps: draft.fps, duration: seconds, brand: draft.kit || null, workspace_id: workspaceId });
      if (words)
        try {
          sessionStorage.setItem(`rafiq-motion-kickoff:${project.id}`, words);
        } catch {
          // the words just won't be sent for you
        }
      rememberModel(model.id);
      void motionCell.refresh({ anew: true }).catch(() => undefined);
      if (words) launchOrb(sendButton.current, ANY_CHAT);
      kept = { ...draft, text: words ? "" : draft.text, length: "" };
      navigate(`/motion/${project.id}`);
    } catch (e) {
      notifyFailed(t("ما قدرت أبدأ"), e);
      setBusy(false);
    }
  }

  async function remove(video: MotionProjectSummary) {
    motionCell.set((now) => (now ?? []).filter((p) => p.id !== video.id));
    try {
      await deleteMotionProject(video.id);
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void list.refresh();
    }
  }

  const options: PlusItem[] = [
    ...KITS.map((k, i) => ({ id: `kit-${k.id}`, label: k.label, on: draft.kit === k.id, after: i ? undefined : t("الهوية"), stay: true, run: () => patch({ kit: k.id }) })),
    ...[24, 30, 60].map((n, i) => ({ id: `fps-${n}`, label: t("{0} إطار بالثانية", { 0: n }), on: draft.fps === n, after: i ? undefined : t("النعومة"), stay: true, run: () => patch({ fps: n }) })),
  ];
  const ideas = ideasFor("video");
  const ask = t("احكي القصة: شو بيصير، وكم مدته؟");

  return (
    <div className="home home-slim">
      <PageTop title={t("الفيديو.")} line={t("إنت احكي القصة، والباقي علينا")} person="motion" writing={draft.text.trim().length > 0} />

      <AskBox
        ref={box}
        className="home-box"
        value={draft.text}
        onChange={(text) => patch({ text })}
        label={ask}
        placeholder={ask}
        rows={2}
        autoFocus
        onSend={() => void start(draft.text.trim())}
        sendLabel={t("ابدأ")}
        sendTitle={model ? t("ابدأ") : t("أضف نموذج شغّال أولاً")}
        canSend={Boolean(model) && !busy}
        sendRef={sendButton}
        tools={
          <>
            <ModelMenu models={usable} value={model?.id ?? ""} onChange={setModelId} empty={t("أضف نموذج شغّال أولاً")} />
            <ActionMenu
              title={t("خيارات الفيديو")}
              className="tap tap-text"
              items={options}
              trigger={
                <>
                  <AdjustIcon className="h-4 w-4" />
                  <span className="num" dir="ltr">
                    {lengthOf(seconds)} · {draft.fps}fps
                  </span>
                </>
              }
            >
              {(run) => (
                <>
                  <p className="menu-head">{t("المدة (ثواني)")}</p>
                  <div className="px-2 pb-1">
                    <input
                      type="number"
                      min={1}
                      max={7200}
                      value={draft.length}
                      onChange={(e) => patch({ length: e.currentTarget.value })}
                      onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
                      placeholder={t("من كلامك")}
                      aria-label={t("المدة (ثواني)")}
                      className="input num h-8 w-full"
                      dir="auto"
                    />
                  </div>
                  <div className="menu-line" />
                  <button type="button" role="menuitem" className="menu-row outline-none" onClick={run(() => void start(""))} disabled={!model}>
                    {t("ابدأ مشروع فاضي")}
                  </button>
                </>
              )}
            </ActionMenu>
            <div className="home-choices">
              <Segments label={t("النسبة")} value={draft.aspect} onChange={(aspect) => patch({ aspect })} options={ASPECTS} />
            </div>
          </>
        }
      />
      {modelsList.error && !modelsList.data && <LoadFailed className="mt-4" text={t("ما قدرت أحمّل النماذج.")} error={modelsList.error} onRetry={() => void modelsList.refresh()} />}

      <section className="mt-8">
        <Works
          title={t("فيديوهاتك")}
          items={videos}
          error={list.error}
          failed={t("ما قدرت أجيب المشاريع")}
          retry={() => void list.refresh()}
          onMenu={(video) =>
            menu(() => [
                { id: "open", label: t("افتح المشروع"), onSelect: () => navigate(`/motion/${video.id}`) },
                { id: "delete", label: t("احذف المشروع"), onSelect: () => void remove(video), danger: true },
              ])
          }
          empty={
            <Ideas
              ideas={ideas}
              Icon={MovieIcon}
              onPick={(i) => {
                patch({ text: `${ideas[i]} ` });
                box.current?.focus();
              }}
            />
          }
        >
          {(video) => (
            <>
              <Tile
                open={() => navigate(`/motion/${video.id}`)}
                name={video.title}
                hint={`${video.width}×${video.height} · ${video.fps}fps · v${video.version}`}
                sub={[video.last_render?.status === "done" && t("مصدَّر"), timeAgo(video.updated_at)].filter(Boolean).join(" · ")}
                pic={
                  <span className="tile-pic block">
                    <ReelFace id={video.id} width={video.width} height={video.height} />
                    <span className="tile-length num" dir="ltr">
                      {lengthOf(video.duration)}
                    </span>
                  </span>
                }
              />
              <SureButton label={t("احذف المشروع")} onSure={() => void remove(video)} className="tap tap-m tile-act" />
            </>
          )}
        </Works>
      </section>
    </div>
  );
}
