/** The models: one line each, and adding one in three small questions. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { deleteModel, getUsage, listAccounts } from "../lib/api";
import { useCell } from "../lib/cached";
import { modelsCell } from "../lib/lists";
import { PROVIDERS } from "../lib/providers";
import { notifyFailed } from "../lib/toast";
import type { AuthAccount, LlmModel, Provider, UsageByModel } from "../lib/types";
import { usePageMenu } from "../components/ContextMenu";
import { PlusIcon } from "../components/Icons";
import { PageScene } from "../components/PageScene";
import { Skeleton } from "../components/easy/skeleton";
import { LoadFailed } from "../components/ui";
import { AddModel } from "../features/models/AddModel";
import { FreeModelProgress, useFreeModel } from "../features/models/FreeModel";
import { ModelLine, money } from "../features/models/ModelLine";
import { t } from "../i18n";

const NO_MODELS: LlmModel[] = [];

export function ModelsPage() {
  const navigate = useNavigate();
  const list = useCell(modelsCell);
  const models = list.data ?? NO_MODELS;
  // `/models?add=<provider>` (from a connected account) opens the form on that provider.
  const [params, setParams] = useSearchParams();
  const asked = PROVIDERS.find((p) => p.value === params.get("add"))?.value;
  const [adding, setAdding] = useState<{ provider?: Provider } | null>(asked ? { provider: asked } : null);
  const [open, setOpen] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [cheer, setCheer] = useState(0);
  const [accounts, setAccounts] = useState<AuthAccount[]>([]);
  // What each model has cost over the last 30 days, by its id.
  const [spend, setSpend] = useState<Map<string, UsageByModel>>(new Map());

  useEffect(() => {
    if (!asked) return;
    setAdding({ provider: asked });
    setParams({}, { replace: true });
  }, [asked, setParams]);

  const loadAccounts = useCallback(() => void listAccounts().then(setAccounts).catch(() => undefined), []);
  const loadExtras = useCallback(() => {
    loadAccounts();
    void getUsage(30)
      .then((usage) => setSpend(new Map((usage.by_model ?? []).filter((u) => u.model_ref).map((u) => [u.model_ref as string, u]))))
      .catch(() => undefined);
  }, [loadAccounts]);
  // What sits beside each model; the models show without waiting for it.
  useEffect(loadExtras, [loadExtras]);

  const done = useCallback((id: string) => {
    setAdded(id);
    setAdding(null);
    setCheer((n) => n + 1);
  }, []);

  const remove = useCallback(async (id: string) => {
    const without = () => modelsCell.set((prev) => (prev ?? []).filter((m) => m.id !== id));
    without();
    try {
      await deleteModel(id);
      without();
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void modelsCell.refresh({ anew: true }).catch(() => undefined);
    }
  }, []);

  usePageMenu(() => [
    { id: "add-model", label: t("أضف نموذج"), onSelect: () => setAdding({}) },
    {
      id: "refresh",
      label: t("حدّث القائمة"),
      onSelect: () => {
        void list.refresh();
        loadExtras();
      },
    },
  ]);

  const standing = useMemo(() => {
    const broken = models.filter((m) => m.verify_ok === false || (m.auth_method === "oauth" && m.account_status !== "connected")).length;
    if (broken) return broken === 1 ? t("في واحد بدّه إصلاح") : t("{0} بدهم إصلاح", { 0: broken });
    const cost = [...spend.values()].reduce((sum, u) => sum + u.cost_usd, 0);
    if (cost > 0) return t("{0} بآخر 30 يوم", { 0: `\u2066${money(cost)}\u2069` });
    return models.length ? t("كلهم شغّالين") : t("العقل اللي بيفكّر");
  }, [models, spend]);

  const first = Boolean(list.data) && models.length === 0;
  return (
    <div className="home home-slim models-page">
      <div className="home-top">
        <PageScene person="models" cheer={cheer} />
        <h1 className="home-title">
          {t("النماذج.")}
          <br />
          <span className="num" style={{ color: "var(--color-ink-muted)", font: "inherit" }}>
            {standing}
          </span>
        </h1>
        <div className="flex h-[52px] items-start gap-1.5 pt-2.5">
          {!adding && !first && (
            <button type="button" className="tap tap-text tap-go" onClick={() => setAdding({})}>
              <PlusIcon className="h-4 w-4" />
              {t("موديل جديد")}
            </button>
          )}
          {models.length > 1 && (
            <button type="button" className="tap tap-text on-bg" onClick={() => navigate("/compare")}>
              {t("قارن اثنين")}
            </button>
          )}
        </div>
      </div>

      <div className="page-panel">
        {adding || first ? (
          <AddModel
            key={adding?.provider ?? "new"}
            initialProvider={adding?.provider}
            onCancel={() => (first ? navigate("/") : setAdding(null))}
            onCreated={(m) => {
              modelsCell.set((prev) => [...(prev ?? []).filter((x) => x.id !== m.id), m]);
              done(m.id);
              loadAccounts();
            }}
          />
        ) : list.error && !list.data ? (
          <LoadFailed text={t("ما قدرت أحمّل النماذج.")} error={list.error} onRetry={() => void list.refresh()} />
        ) : !list.data ? (
          <div className="flex flex-col gap-2 p-3" aria-hidden>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 !rounded-xl" />
            ))}
          </div>
        ) : (
          <>
            <ul className="agents">
              {models.map((m, i) => (
                <ModelLine key={m.id} model={m} index={i} usage={spend.get(m.id)} open={m.id === open} fresh={m.id === added} models={models} accounts={accounts} onOpen={setOpen} onDelete={remove} onAccounts={loadAccounts} />
              ))}
            </ul>
            <Downloading onAdded={done} />
          </>
        )}
      </div>
    </div>
  );
}

/** A free model on its way down, while the list is on screen. */
function Downloading({ onAdded }: { onAdded: (id: string) => void }) {
  const { job, working } = useFreeModel((id) => void modelsCell.refresh({ anew: true }).then(() => onAdded(id)));
  if (!working) return null;
  return (
    <div className="border-t px-4 py-3.5" style={{ borderColor: "var(--color-border)" }}>
      <FreeModelProgress job={job} />
    </div>
  );
}
