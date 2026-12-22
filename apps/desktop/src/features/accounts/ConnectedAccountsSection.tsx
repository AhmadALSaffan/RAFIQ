/**
 * Settings → «الحسابات المتصلة»: providers you sign in to with an account (GitHub Copilot
 * today), who is connected, which agents use each account, and connect / disconnect.
 *
 * Disconnecting one account only affects the agents bound to it — they stop and ask to
 * reconnect; no agent silently switches to another login or key.
 */

import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { disconnectAccount, listAccountProviders, listAccounts } from "../../lib/api";
import { PROVIDERS, providerMeta } from "../../lib/providers";
import type { AccountProvider, AuthAccount, Provider } from "../../lib/types";
import { timeAgo } from "../../lib/time";
import { BrandMark } from "../../components/BrandMark";
import { PlusIcon } from "../../components/Icons";
import { SureButton } from "../../components/SureButton";
import { Reveal } from "../../components/ui";
import { Hint, Row, Section } from "../settings/controls";
import { ConnectAccount } from "./ConnectAccount";
import { accountLabel } from "./labels";
import { AuthAICard } from "./AuthAICard";

import { t } from "../../i18n";
import { Skeleton } from "../../components/easy/skeleton";
// AuthAI fronts several services; the user picks which account to sign in with.
const AUTHAI_TARGETS = [
  { id: "openai", label: "ChatGPT" },
  { id: "xai", label: "Grok" },
  { id: "github", label: "GitHub Copilot" },
];

export function ConnectedAccountsSection() {
  const [providers, setProviders] = useState<AccountProvider[]>([]);
  const [accounts, setAccounts] = useState<AuthAccount[]>([]);
  const [connecting, setConnecting] = useState<Provider | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([listAccountProviders(), listAccounts()]);
      setProviders(p);
      setAccounts(a);
    } catch {
      // The section stays usable; the next action reloads.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const keyProviders = PROVIDERS.filter((p) => !p.account && !p.accountOptional && p.needsKey).map((p) => p.label);

  return (
    <Section title={t("الحسابات المتصلة")}>
      <Hint>{t("مزوّدين بتسجّل عندهم دخول بحسابك بدل المفتاح. التوكن بينحفظ بخزنة ويندوز — مش بقاعدة البيانات — وكل نموذج بيستعمل الحساب اللي اخترته إله بس.")}</Hint>
      {loading ? (
        <Skeleton className="h-16 rounded-[10px]" />
      ) : (
        <>
          {providers
            // An experimental adapter only shows once the user has switched it on below.
            .filter((provider) => !provider.experimental || provider.available)
            .map((provider) => {
              const mine = accounts.filter((a) => a.provider === provider.id);
              const connected = mine.filter((a) => a.status === "connected").length;
              const open = connecting === provider.id;
              return (
                <Row
                  key={provider.id}
                  label={
                    <span className="flex items-center gap-2.5">
                      <BrandMark provider={provider.id} className="h-[18px] w-[18px] shrink-0" />
                      <bdi>{provider.name}</bdi>
                      {provider.experimental && <span className="set-note">{t("تجريبي")}</span>}
                    </span>
                  }
                  hint={!provider.available ? provider.unavailable_reason : connected ? t(connected === 1 ? "{0} حساب متصل" : "{0} حسابات متصلة", { 0: connected }) : t("ما في حساب متصل")}
                  below={
                    <>
                      <Reveal open={open}>
                        {open && provider.id === "authai" && !target && (
                          <div className="set-sheet flex flex-wrap items-center gap-1.5">
                            <span className="set-note">{t("سجّل دخول بـ:")}</span>
                            {AUTHAI_TARGETS.map((to) => (
                              <button key={to.id} type="button" className="tap tap-m tap-text tap-field" onClick={() => setTarget(to.id)}>
                                {to.label}
                              </button>
                            ))}
                            <button type="button" className="tap tap-m tap-text" onClick={() => setConnecting(null)}>
                              {t("إلغاء")}
                            </button>
                          </div>
                        )}
                        {open && (provider.id !== "authai" || target) && (
                          <div className="pt-2">
                            <ConnectAccount
                              provider={provider.id}
                              target={provider.id === "authai" ? (target ?? undefined) : undefined}
                              providerName={
                                provider.id === "github_copilot"
                                  ? "GitHub"
                                  : provider.id === "authai"
                                    ? (AUTHAI_TARGETS.find((to) => to.id === target)?.label ?? provider.name)
                                    : provider.name
                              }
                              onCancel={() => {
                                setConnecting(null);
                                setTarget(null);
                              }}
                              onConnected={() => {
                                setConnecting(null);
                                setTarget(null);
                                void reload();
                              }}
                            />
                          </div>
                        )}
                      </Reveal>
                      {mine.length > 0 && (
                        <ul className="set-list">
                          {mine.map((account) => (
                            <AccountLine
                              key={account.id}
                              account={account}
                              onReconnect={() => {
                                setTarget(null);
                                setConnecting(provider.id);
                              }}
                              onDisconnected={() => void reload()}
                            />
                          ))}
                        </ul>
                      )}
                    </>
                  }
                >
                  {!open && (
                    <button
                      type="button"
                      className="tap tap-text tap-field"
                      disabled={!provider.available}
                      onClick={() => {
                        setTarget(null);
                        setConnecting(provider.id);
                      }}
                    >
                      <PlusIcon className="h-4 w-4" />
                      {mine.length ? t("اربط حساب تاني") : t("اربط حساب")}
                    </button>
                  )}
                </Row>
              );
            })}
          <AuthAICard onChanged={() => void reload()} />
          <Row
            label={t("مفتاح API")}
            hint={
              <>
                {keyProviders.join(t("، "))} {t("— بتشتغل بمفتاح بتحطه من صفحة النماذج. تسجيل الدخول بالحساب بينضاف بس للمزوّد اللي بيسمح فيه رسمياً للتطبيقات التانية.")}
              </>
            }
          />
        </>
      )}
    </Section>
  );
}

function AccountLine({
  account,
  onReconnect,
  onDisconnected,
}: {
  account: AuthAccount;
  onReconnect: () => void;
  onDisconnected: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const connected = account.status === "connected";
  // A connected account no agent uses yet: one click to the model list it offers.
  const canAdd = connected && !account.used_by.length && Boolean(providerMeta(account.provider as Provider).account);

  async function disconnect() {
    setBusy(true);
    try {
      await disconnectAccount(account.id);
      onDisconnected();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="!py-1">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <bdi dir="ltr" className="truncate font-medium">
            {accountLabel(account.provider, account.label)}
          </bdi>
          {!connected && (
            <span className="text-xs" style={{ color: "var(--color-danger)" }}>
              {t("مفصول")}
            </span>
          )}
        </p>
        <p className="truncate text-xs" style={{ color: "var(--color-ink-muted)" }}>
          {account.used_by.length ? t("بيستعمله: {0}", { 0: account.used_by.join(t("، ")) }) : t("ما في نموذج بيستعمله لسا")}
          {account.verified_at && t(" · انربط {0}", { 0: timeAgo(account.verified_at) })}
        </p>
      </div>
      {!connected && (
        <button type="button" className="tap tap-text" onClick={onReconnect}>
          {t("أعد الربط")}
        </button>
      )}
      {canAdd && (
        <button type="button" className="tap tap-text" onClick={() => navigate(`/models?add=${account.provider}`)}>
          <PlusIcon className="h-4 w-4" />
          {t("أضف نموذج")}
        </button>
      )}
      {connected && (
        <SureButton
          className="tap"
          disabled={busy}
          label={account.used_by.length ? t("رح يوقف {0} لحتى تربطه من جديد", { 0: account.used_by.join(t("، ")) }) : t("افصل الحساب")}
          ask={t("افصل")}
          onSure={() => void disconnect()}
        />
      )}
    </li>
  );
}
