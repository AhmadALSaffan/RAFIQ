/** One model: a line with its name and what it cost, that opens in its place for its settings.
 *  A broken one says what's wrong, and what fixes it, without being opened. */

import { memo, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { providerLabel, setModelAccount, setModelFallback, setModelKey, verifyModel } from "../../lib/api";
import { showGuide, isGuideKind } from "../../lib/guides";
import { modelsCell } from "../../lib/lists";
import { easeOutExpo } from "../../lib/motion";
import { timeAgo } from "../../lib/time";
import { notify, notifyFailed } from "../../lib/toast";
import type { AuthAccount, LlmModel, UsageByModel } from "../../lib/types";
import { BrandMark } from "../../components/BrandMark";
import { useElementMenu } from "../../components/ContextMenu";
import { ChevronDownIcon, RefreshIcon, SpinnerIcon, TrashIcon } from "../../components/Icons";
import { ActionMenu } from "../../components/PlusMenu";
import { PriceTag } from "../../components/PriceTag";
import { Reveal } from "../../components/ui";
import { accountLabel } from "../accounts/labels";
import { ConnectAccount } from "../accounts/ConnectAccount";
import { AgentKnowledge } from "./AgentKnowledge";
import { t } from "../../i18n";

const put = (next: LlmModel) => modelsCell.set((all) => (all ?? []).map((m) => (m.id === next.id ? next : m)));
export const money = (usd: number) => `$${usd.toFixed(usd > 0 && usd < 1 ? 3 : 2)}`;

export const ModelLine = memo(function ModelLine({
  model,
  index,
  usage,
  open,
  fresh,
  models,
  accounts,
  onOpen,
  onDelete,
  onAccounts,
}: {
  model: LlmModel;
  index: number;
  /** Its last 30 days, when it has been used. */
  usage?: UsageByModel;
  open: boolean;
  /** Just added. */
  fresh: boolean;
  /** All of them: any other can take over for this one. */
  models: LlmModel[];
  /** Connected accounts, any provider's. */
  accounts: AuthAccount[];
  onOpen: (id: string | null) => void;
  onDelete: (id: string) => void;
  onAccounts: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [fix, setFix] = useState<"key" | "account" | null>(null);
  const menu = useElementMenu();
  const signsIn = model.auth_method === "oauth";
  const unplugged = signsIn && model.account_status !== "connected";
  const broken = model.verify_ok === false || unplugged;
  const wrongKey = !signsIn && model.has_key && model.verify_kind === "bad_key";

  async function change(what: () => Promise<LlmModel>, failed: string) {
    setTesting(true);
    try {
      const next = await what();
      put(next);
      return next;
    } catch (e) {
      notifyFailed(failed, e);
    } finally {
      setTesting(false);
    }
  }
  const test = () => change(() => verifyModel(model.id), t("ما قدرت أفحصه"));

  return (
    <li
      className={`agent ${fresh ? "flash-accent" : ""}`}
      data-open={open}
      style={{ ["--i" as string]: Math.min(index, 10) }}
      onContextMenu={menu(() => [
        { id: "verify", label: t("افحص من جديد"), onSelect: () => void test(), disabled: testing },
        { id: "copy-id", label: t("انسخ اسم الموديل"), onSelect: () => void navigator.clipboard.writeText(model.model_id) },
        { id: "delete", label: t("احذف النموذج"), onSelect: () => onOpen(model.id), danger: true },
      ])}
    >
      <button type="button" className="agent-line" aria-expanded={open} onClick={() => onOpen(open ? null : model.id)}>
        <span className="agent-logo">
          <BrandMark provider={model.provider} className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-snug">
            <bdi>{model.name}</bdi>
          </span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--color-ink-muted)" }}>
            {testing ? t("عم يفحصه…") : providerLabel(model.provider)}
          </span>
        </span>
        {testing && <SpinnerIcon className="h-4 w-4 shrink-0" />}
        {usage && usage.cost_usd > 0 && (
          <span className="num shrink-0 font-semibold" dir="ltr" title={t("آخر 30 يوم")}>
            {money(usage.cost_usd)}
          </span>
        )}
        <ChevronDownIcon className="agent-chev" />
      </button>

      {broken && !testing && (
        <div className="agent-warn" role="status">
          <span className="min-w-40 flex-1">{unplugged ? t("الحساب مفصول") : (model.verify_error ?? t("ما اشتغل"))}</span>
          {unplugged ? (
            <button type="button" className="tap tap-m tap-text tap-field" onClick={() => setFix("account")}>
              {t("سجّل دخول")}
            </button>
          ) : wrongKey ? (
            <button type="button" className="tap tap-m tap-text tap-field" onClick={() => setFix("key")}>
              {t("حط مفتاح جديد")}
            </button>
          ) : (
            <button type="button" className="tap tap-m tap-text tap-field" onClick={() => void test()}>
              {t("جرّب كمان مرة")}
            </button>
          )}
          {isGuideKind(model.verify_kind) && (
            <button type="button" className="tap tap-m tap-text" onClick={() => showGuide({ kind: model.verify_kind as never, provider: model.provider })}>
              {t("شو أعمل؟")}
            </button>
          )}
        </div>
      )}
      <Reveal open={fix !== null && !open}>
        <div className="agent-set pt-1">{fix === "key" ? <NewKey model={model} onDone={() => setFix(null)} /> : <SignIn model={model} onDone={() => (setFix(null), onAccounts())} onCancel={() => setFix(null)} />}</div>
      </Reveal>

      <Reveal open={open}>
        <Settings model={model} usage={usage} models={models} accounts={accounts.filter((a) => a.provider === model.provider && a.status === "connected")} testing={testing} onTest={() => void test()} onDelete={() => onDelete(model.id)} onAccount={(id) => void change(() => setModelAccount(model.id, id), t("ما قدرت أبدّل الحساب"))} onAccounts={onAccounts} />
      </Reveal>
    </li>
  );
});

function Settings({ model, usage, models, accounts, testing, onTest, onDelete, onAccount, onAccounts }: { model: LlmModel; usage?: UsageByModel; models: LlmModel[]; accounts: AuthAccount[]; testing: boolean; onTest: () => void; onDelete: () => void; onAccount: (id: string) => void; onAccounts: () => void }) {
  const [entry, setEntry] = useState<"key" | "account" | null>(null);
  const [sure, setSure] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const signsIn = model.auth_method === "oauth";
  const others = models.filter((m) => m.id !== model.id);
  const spare = others.find((m) => m.id === model.fallback_model_id);
  const tokens = (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);

  async function fallBack(id: string | null) {
    try {
      put(await setModelFallback(model.id, id));
    } catch (e) {
      notifyFailed(t("ما قدرت أحفظها"), e);
    }
  }

  return (
    <div className="agent-set">
      {model.verify_ok && model.supports_tools === false && (
        <p className="pb-2 text-[13px]" style={{ color: "var(--color-pending)" }}>
          {t("هالموديل ما بيدعم استدعاء الأدوات — ممكن يحكي بس ما يقدر ينفّذ شي على جهازك.")}
        </p>
      )}
      <Row label={t("الموديل")}>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={model.model_id}>
          <bdi>{model.model_id}</bdi>
        </span>
        <PriceTag price={model.price} />
      </Row>
      <Row label={t("الدخول")}>
        <span className="min-w-0 flex-1 truncate">
          {signsIn ? <bdi>{model.account_label ? accountLabel(model.provider, model.account_label) : t("حساب")}</bdi> : model.has_key ? t("مفتاح API") : t("بدون مفتاح")}
        </span>
        {signsIn ? (
          <ActionMenu
            title={t("بدّل الحساب")}
            className="tap tap-m tap-text"
            trigger={t("بدّله")}
            items={[
              ...accounts.map((a) => ({ id: a.id, label: accountLabel(a.provider, a.label), on: a.id === model.account_id, run: () => a.id !== model.account_id && onAccount(a.id) })),
              { id: "new", label: t("حساب ثاني"), after: accounts.length > 0 ? (true as const) : undefined, run: () => setEntry("account") },
            ]}
          />
        ) : model.has_key ? (
          <button type="button" className="tap tap-m tap-text" aria-expanded={entry === "key"} onClick={() => setEntry((v) => (v ? null : "key"))}>
            {t("غيّره")}
          </button>
        ) : null}
      </Row>
      <Reveal open={entry !== null}>
        <div className="p-1 pb-3">
          {entry === "key" ? (
            <NewKey model={model} onDone={() => setEntry(null)} />
          ) : (
            <SignIn
              model={model}
              onCancel={() => setEntry(null)}
              onDone={() => {
                setEntry(null);
                onAccounts();
              }}
            />
          )}
        </div>
      </Reveal>
      {others.length > 0 && (
        <Row label={t("إذا تعطّل")}>
          <span className="agent-hint" title={t("إذا المزوّد ضل يرفض أو وقع، الطلب بيروح للنموذج الاحتياطي تلقائياً.")}>
            {t("مين يكمّل بداله")}
          </span>
          <ActionMenu
            title={t("النموذج الاحتياطي")}
            className="tap tap-m tap-text"
            trigger={
              <>
                <bdi className="max-w-44 truncate">{spare?.name ?? t("ولا حدا")}</bdi>
                <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
              </>
            }
            items={[
              { id: "none", label: t("ولا حدا"), on: !spare, run: () => void fallBack(null) },
              ...others.map((m) => ({ id: m.id, label: m.name, icon: <BrandMark provider={m.provider} className="h-4 w-4" />, on: m === spare, run: () => void fallBack(m.id) })),
            ]}
          />
        </Row>
      )}
      <AgentKnowledge agent={model} agents={models} />
      <Row label={t("آخر 30 يوم")}>
        <span className="num min-w-0 flex-1">
          <bdi className="font-semibold">{money(usage?.cost_usd ?? 0)}</bdi>
          <span className="text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {" · "}
            {t("{0} طلب", { 0: (usage?.calls ?? 0).toLocaleString("en") })}
            {" · "}
            {t("{0} توكن", { 0: tokens.toLocaleString("en") })}
          </span>
        </span>
      </Row>
      <Row label={t("الحالة")}>
        <span className="min-w-0 flex-1" title={model.verified_at ? t("آخر فحص {0}", { 0: timeAgo(model.verified_at) }) : undefined}>
          <span style={{ color: model.verify_ok ? "var(--color-success)" : model.verify_ok === false ? "var(--color-danger)" : undefined }}>{model.verify_ok ? t("بيشتغل تمام") : model.verify_ok === false ? t("ما اشتغل") : t("ما انفحص")}</span>
          {model.verified_at && (
            <span className="text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
              {" · "}
              {timeAgo(model.verified_at)}
            </span>
          )}
        </span>
        <button type="button" className="tap tap-m tap-text" disabled={testing} onClick={onTest}>
          {testing ? <SpinnerIcon className="h-3.5 w-3.5" /> : <RefreshIcon className="h-3.5 w-3.5" />}
          {t("افحصه")}
        </button>
        <button
          type="button"
          className={`tap tap-m tap-text ${sure ? "tap-no" : ""}`}
          onClick={() => {
            if (sure) return onDelete();
            setSure(true);
            clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setSure(false), 4000);
          }}
        >
          <TrashIcon className="h-3.5 w-3.5" />
          {sure ? t("متأكد؟") : t("احذفه")}
        </button>
      </Row>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="agent-row">
      <span className="agent-label">{label}</span>
      {children}
    </div>
  );
}

/** A new key in place of the old one: tried first, and saved only if it works. */
function NewKey({ model, onDone }: { model: LlmModel; onDone: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      put(await setModelKey(model.id, key.trim()));
      notify({ type: "success", title: t("«{0}» شغّال بالمفتاح الجديد", { 0: model.name }) });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <motion.form initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.2, ease: easeOutExpo } }} onSubmit={(e) => void save(e)} className="flex flex-wrap items-center gap-2">
      <input value={key} onChange={(e) => setKey(e.target.value)} type="password" className="input h-9 min-w-48 flex-1 py-0 font-mono" placeholder={t("المفتاح الجديد")} aria-label={t("المفتاح الجديد")} dir={key ? "ltr" : undefined} autoComplete="off" autoFocus />
      <button type="submit" className="tap tap-text tap-go" disabled={busy || !key.trim()}>
        {busy && <SpinnerIcon className="h-3.5 w-3.5" />}
        {busy ? t("عم يجرّبه…") : t("احفظ")}
      </button>
      <button type="button" className="tap tap-text" onClick={onDone}>
        {t("إلغاء")}
      </button>
      {error && (
        <p className="w-full text-[13px]" role="alert" style={{ color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
    </motion.form>
  );
}

function SignIn({ model, onDone, onCancel }: { model: LlmModel; onDone: () => void; onCancel: () => void }) {
  return (
    <ConnectAccount
      provider={model.provider}
      providerName={model.provider === "github_copilot" ? "GitHub" : providerLabel(model.provider)}
      onCancel={onCancel}
      onConnected={(account) => {
        setModelAccount(model.id, account.id)
          .then(put)
          .catch((e) => notifyFailed(t("ما قدرت أبدّل الحساب"), e))
          .finally(onDone);
      }}
    />
  );
}
