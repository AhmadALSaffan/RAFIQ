import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { disconnectIntegration, pollTrackers, verifyIntegration } from "../lib/api";
import type { IntegrationAccount, IntegrationProvider } from "../lib/types";
import { useCell } from "../lib/cached";
import { integrationProvidersCell, integrationsCell } from "../lib/lists";
import { timeAgo } from "../lib/time";
import { useElementMenu, usePageMenu } from "../components/ContextMenu";
import { BellIcon, ChevronDownIcon, ExternalIcon, LockIcon, PlusIcon, SpinnerIcon } from "../components/Icons";
import { PageDialog } from "../components/PageDialog";
import { PageTop } from "../components/PageTop";
import { SureButton } from "../components/SureButton";
import { LoadFailed, Reveal } from "../components/ui";
import { Skeleton } from "../components/easy/skeleton";
import { ConnectForm } from "../features/integrations/ConnectForm";
import { AccountSettings } from "../features/integrations/AccountSettings";
import { Channels } from "../features/integrations/Channels";
import { Automations } from "../features/integrations/Automations";
import { ActionLog } from "../features/integrations/ActionLog";
import { CapabilityTable } from "../features/integrations/CapabilityTable";
import { notify, notifyFailed } from "../lib/toast";
import { BrandMark } from "../components/BrandMark";

import { t } from "../i18n";
const NO_PROVIDERS: IntegrationProvider[] = [];
const NO_ACCOUNTS: IntegrationAccount[] = [];

export function IntegrationsPage() {
  const navigate = useNavigate();
  const providersList = useCell(integrationProvidersCell, { maxAge: 600_000 });
  const accountsList = useCell(integrationsCell);
  const providers = providersList.data ?? NO_PROVIDERS;
  const accounts = accountsList.data ?? NO_ACCOUNTS;
  const loading = providersList.loading || accountsList.loading;
  const failed = (!providersList.data && providersList.error) || (!accountsList.data && accountsList.error);
  const setAccounts = (next: (prev: IntegrationAccount[]) => IntegrationAccount[]) => integrationsCell.set((prev) => next(prev ?? []));
  const [adding, setAdding] = useState(false);
  const [connecting, setConnecting] = useState<IntegrationProvider | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [cheer, setCheer] = useState(0);

  const refreshAll = () => Promise.all([providersList.refresh(), accountsList.refresh()]);

  usePageMenu(() => [
    { id: "refresh", label: t("حدّث الحسابات"), onSelect: () => void refreshAll() },
    { id: "work", label: t("روح لشغلي"), onSelect: () => navigate("/work"), disabled: accounts.length === 0 },
    { id: "poll", label: t("شوف الجديد هلّق"), onSelect: () => void checkNow(), disabled: accounts.length === 0 },
  ]);

  async function checkNow() {
    try {
      const { new: count } = await pollTrackers();
      notify({ type: "success", title: count ? t("{0} تنبيه جديد", { 0: count }) : t("ما في جديد") });
    } catch (err) {
      notify({ type: "error", title: err instanceof Error ? err.message : t("ما زبط") });
    }
  }

  const connected = useMemo(() => new Set(accounts.map((a) => a.provider)), [accounts]);
  const broken = accounts.filter((a) => a.verify_ok === false).length;
  const n = accounts.length;
  const closeAdd = () => {
    setAdding(false);
    setConnecting(null);
  };

  return (
    <div className="home home-slim">
      <PageTop
        title={t("الربط.")}
        line={loading || failed ? t("شغلك وفريقك مع رفيق") : n === 0 ? t("وصّل رفيق بشغلك") : broken ? t("في حساب بده نظرة") : n === 1 ? t("حساب واحد، وشغّال") : t("{0} حسابات، وكلها شغّالة", { 0: n })}
        person="connect"
        cheer={cheer}
      >
        {n > 0 && (
          <div className="flex h-[52px] items-start gap-1.5 pt-2.5">
            <button type="button" className="tap tap-text tap-go" onClick={() => setAdding(true)}>
              <PlusIcon className="h-4 w-4" />
              {t("اربط حساب")}
            </button>
            <button type="button" className="tap tap-text on-bg" onClick={() => navigate("/work")}>
              {t("افتح شغلي")}
            </button>
          </div>
        )}
      </PageTop>

      {failed ? (
        <div className="page-panel p-4">
          <LoadFailed text={t("ما قدرت أحمّل الربط.")} error={failed} onRetry={() => void refreshAll()} />
        </div>
      ) : (
        <>
          <div className="page-panel">
            {loading ? (
              <div className="flex flex-col gap-2 p-3" aria-hidden>
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-12 !rounded-xl" />
                ))}
              </div>
            ) : n > 0 ? (
              <ul className="agents">
                {accounts.map((account, i) => (
                  <AccountLine
                    key={account.id}
                    account={account}
                    index={i}
                    provider={providers.find((p) => p.id === account.provider)}
                    open={open === account.id}
                    onOpen={(v) => setOpen(v ? account.id : null)}
                    onUpdated={(next) => setAccounts((prev) => prev.map((a) => (a.id === next.id ? next : a)))}
                    onRemoved={() => setAccounts((prev) => prev.filter((a) => a.id !== account.id))}
                  />
                ))}
              </ul>
            ) : (
              <div className="p-5">
                <Providers providers={providers} connected={connected} onPick={setConnecting} />
              </div>
            )}
          </div>

          {!loading && (
            <>
              {n > 0 && (
                <div className="page-panel panel-set">
                  <Automations />
                </div>
              )}
              <div className="page-panel panel-set">
                <Channels />
              </div>
              {n > 0 && (
                <div className="page-panel panel-set">
                  <ActionLog />
                </div>
              )}
              <button type="button" className="tap tap-m tap-text on-bg mt-3" onClick={() => setComparing(true)}>
                {t("شو بتدعم كل منصّة؟")}
              </button>
            </>
          )}
        </>
      )}

      <PageDialog open={adding || connecting !== null} onClose={closeAdd} title={connecting ? t("ربط {0}", { 0: connecting.name }) : t("شو بدك تربط؟")} width={connecting ? 520 : 680}>
        {connecting ? (
          <ConnectForm
            key={connecting.id}
            provider={connecting}
            onCancel={() => (adding ? setConnecting(null) : closeAdd())}
            onConnected={(account) => {
              setAccounts((prev) => [...prev, account]);
              setCheer((c) => c + 1);
              closeAdd();
            }}
          />
        ) : (
          <Providers providers={providers} connected={connected} onPick={setConnecting} />
        )}
      </PageDialog>
      <PageDialog open={comparing} onClose={() => setComparing(false)} title={t("شو بتدعم كل منصّة؟")} width={1000}>
        <CapabilityTable providers={providers} />
      </PageDialog>
    </div>
  );
}

/** What can be connected, in its two kinds. */
function Providers({ providers, connected, onPick }: { providers: IntegrationProvider[]; connected: Set<string>; onPick: (p: IntegrationProvider) => void }) {
  return (
    <>
      {(["tracker", "git"] as const).map((group) => (
        <div key={group} className="mb-5 last:mb-0">
          <p className="mb-1.5 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {group === "tracker" ? t("المهام") : t("الكود وطلبات الدمج")}
          </p>
          <div className="provs">
            {providers
              .filter((p) => (p.group ?? "tracker") === group)
              .map((p) => (
                <button key={p.id} type="button" className="prov" onClick={() => onPick(p)} title={p.blurb}>
                  <BrandMark provider={p.id} className="h-[18px] w-[18px] shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                  {connected.has(p.id) && (
                    <span className="text-xs" style={{ color: "var(--color-success)" }}>
                      {t("مربوط")}
                    </span>
                  )}
                </button>
              ))}
          </div>
        </div>
      ))}
    </>
  );
}

function AccountLine({
  account,
  provider,
  index,
  open,
  onOpen,
  onUpdated,
  onRemoved,
}: {
  account: IntegrationAccount;
  provider?: IntegrationProvider;
  index: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  onUpdated: (next: IntegrationAccount) => void;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const menu = useElementMenu();
  const broken = account.verify_ok === false;

  async function reverify() {
    setBusy(true);
    try {
      onUpdated(await verifyIntegration(account.id));
    } catch (e) {
      notifyFailed(t("ما قدرت أفحصه"), e);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    try {
      await disconnectIntegration(account.id);
      onRemoved();
    } catch (e) {
      notifyFailed(t("ما قدرت أفصل الحساب"), e);
    }
  }

  return (
    <li
      className="agent"
      data-open={open}
      style={{ ["--i" as string]: Math.min(index, 10) }}
      onContextMenu={menu(() => [
        { id: "settings", label: t("إعدادات الحساب"), onSelect: () => onOpen(!open) },
        { id: "verify", label: t("افحص الربط"), onSelect: () => void reverify(), disabled: busy },
        { id: "disconnect", label: t("افصل الحساب"), onSelect: () => onOpen(true), danger: true },
      ])}
    >
      <button type="button" className="agent-line" aria-expanded={open} onClick={() => onOpen(!open)}>
        <span className="agent-logo">
          <BrandMark provider={account.provider} className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-snug">
            <bdi>{account.name}</bdi>
          </span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--color-ink-muted)" }}>
            {busy ? t("عم يفحصه…") : <bdi>{account.account_label || provider?.name}</bdi>}
            {!busy && account.verified_at && t(" · آخر فحص {0}", { 0: timeAgo(account.verified_at) })}
          </span>
        </span>
        {busy && <SpinnerIcon className="h-4 w-4 shrink-0" />}
        {account.settings.read_only && (
          <span className="flex shrink-0 items-center gap-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
            <LockIcon className="h-3.5 w-3.5" />
            {t("قراءة بس")}
          </span>
        )}
        {account.settings.watch.enabled && account.last_check && (
          <span className="shrink-0" style={{ color: account.watch_error ? "var(--color-danger)" : "var(--color-ink-muted)" }} title={account.watch_error ?? t("آخر نظرة {0}", { 0: timeAgo(account.last_check) })}>
            <BellIcon className="h-4 w-4" />
          </span>
        )}
        <ChevronDownIcon className="agent-chev" />
      </button>
      {broken && !busy && (
        <div className="agent-warn" role="status">
          <span className="min-w-40 flex-1" dir="auto">
            {account.verify_error ?? t("ما اشتغل")}
          </span>
          <button type="button" className="tap tap-m tap-text tap-field" onClick={() => void reverify()}>
            {t("جرّب كمان مرة")}
          </button>
        </div>
      )}
      <Reveal open={open}>
        <div className="agent-set">
          <AccountSettings account={account} onSaved={onUpdated} />
          <div className="agent-row mt-2">
            <button type="button" className="tap tap-text" onClick={() => void reverify()} disabled={busy}>
              {t("افحص الربط")}
            </button>
            {provider && (
              <a href={provider.docs_url} target="_blank" rel="noreferrer" className="tap tap-text" title={t("إدارة المفاتيح عند المزوّد")}>
                {t("المفاتيح")}
                <ExternalIcon className="h-3.5 w-3.5" />
              </a>
            )}
            <span className="flex-1" />
            <SureButton className="tap" label={t("افصل الحساب")} ask={t("افصل")} onSure={() => void disconnect()} />
          </div>
        </div>
      </Reveal>
    </li>
  );
}
