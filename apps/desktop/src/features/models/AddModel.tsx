/**
 * Adding a model, one small question at a time: what do you have (a key, a subscription,
 * nothing) → from whom → the key or the sign-in, and which model. It's saved only if it
 * answers. The first-run welcome opens it past the first question, which it asks itself.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createModel, discoverModels, listAccounts } from "../../lib/api";
import { fieldDir } from "../../lib/bidi";
import { modelsCell } from "../../lib/lists";
import { describePrice, priceRank } from "../../lib/price";
import { PROVIDERS, providerMeta, type ProviderMeta } from "../../lib/providers";
import type { AuthAccount, DiscoveredModel, LlmModel, Provider } from "../../lib/types";
import { AutoTextarea } from "../../components/AutoTextarea";
import { BrandMark } from "../../components/BrandMark";
import { ChevronDownIcon, KeyIcon, LaptopIcon, PlusIcon, SearchIcon, SpinnerIcon, UserIcon } from "../../components/Icons";
import { PriceTag } from "../../components/PriceTag";
import { Skeleton } from "../../components/easy/skeleton";
import { Button, DrawnCheck, ErrorText, Field } from "../../components/ui";
import { ConnectAccount } from "../accounts/ConnectAccount";
import { accountLabel } from "../accounts/labels";
import { FreeModel } from "./FreeModel";
import { t } from "../../i18n";

export type Way = "key" | "account" | "free";
type Found = { status: "idle" } | { status: "loading" } | { status: "done"; models: DiscoveredModel[] } | { status: "error"; message: string };

/** The ones already serving a model on this computer or network. */
const SERVERS: Provider[] = ["ollama", "lm_studio", "custom"];

const isPlan = (p: ProviderMeta) => Boolean(p.account || p.accountOptional || p.plan);
const wayOf = (p: ProviderMeta): Way => (p.account || p.plan ? "account" : p.needsKey ? "key" : "free");
const message = (e: unknown) => (e instanceof Error ? e.message : t("صار خطأ غير متوقع"));

/** Where it stands among the three. */
function Steps({ at, title }: { at: number; title: string }) {
  return (
    <>
      <div className="add-steps" role="img" aria-label={t("خطوة {0} من 3", { 0: at })}>
        {[1, 2, 3].map((i) => (
          <i key={i} data-on={i <= at} />
        ))}
      </div>
      <h2 className="mb-3 text-lg font-bold">{title}</h2>
    </>
  );
}

function Back({ onClick, first = false, children }: { onClick: () => void; first?: boolean; children?: ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {children}
      <button type="button" className="tap tap-text" onClick={onClick}>
        {!first && <ChevronDownIcon className="h-3.5 w-3.5 rotate-90 ltr:rotate-90 rtl:-rotate-90" />}
        {first ? t("إلغاء") : t("ارجع")}
      </button>
    </div>
  );
}

export function AddModel({ onCancel, onCreated, initialProvider, initialWay }: { onCancel: () => void; onCreated: (m: LlmModel) => void; initialProvider?: Provider; initialWay?: Way }) {
  const [way, setWay] = useState<Way | null>(initialProvider ? wayOf(providerMeta(initialProvider)) : (initialWay ?? null));
  const [provider, setProvider] = useState<Provider | null>(initialProvider ?? null);
  const [accounts, setAccounts] = useState<AuthAccount[] | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    listAccounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, []);

  if (provider && way)
    return (
      <div className="add">
        {accounts === null ? (
          <Skeleton className="h-40 !rounded-xl" />
        ) : (
          <Connect
            key={provider}
            meta={providerMeta(provider)}
            signIn={way === "account"}
            accounts={accounts.filter((a) => a.provider === provider && a.status === "connected")}
            onAccount={(account) => setAccounts((all) => [...(all ?? []).filter((a) => a.id !== account.id), account])}
            onBack={() => (initialProvider ? onCancel() : setProvider(null))}
            onCreated={onCreated}
          />
        )}
      </div>
    );

  if (!way)
    return (
      <div className="add">
        <Steps at={1} title={t("شو عندك؟")} />
        <div className="ways">
          <button type="button" className="way" onClick={() => setWay("key")}>
            <KeyIcon />
            <b>{t("مفتاح API")}</b>
            <small>{t("من Anthropic أو OpenAI أو غيرهم")}</small>
          </button>
          <button type="button" className="way" onClick={() => setWay("account")}>
            <UserIcon />
            <b>{t("اشتراك")}</b>
            <small>{t("ChatGPT أو Copilot، بتسجيل دخول")}</small>
          </button>
          <button type="button" className="way" onClick={() => setWay("free")}>
            <LaptopIcon />
            <b>{t("ما عندي شي")}</b>
            <small>{t("موديل مجاني بيشتغل على جهازك")}</small>
          </button>
        </div>
        <Back first onClick={onCancel} />
      </div>
    );

  if (way === "free")
    return (
      <div className="add">
        <Steps at={2} title={t("أي حجم بيناسب جهازك؟")} />
        <FreeModel
          onAdded={(id) => {
            void modelsCell.refresh({ anew: true }).then((all) => {
              const ready = all.find((m) => m.id === id);
              if (ready) onCreated(ready);
            });
          }}
        />
        <p className="mb-2 mt-5 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
          {t("عندك سيرفر شغّال من قبل؟")}
        </p>
        <div className="provs">
          {SERVERS.map((p) => (
            <ProviderButton key={p} meta={providerMeta(p)} onClick={() => setProvider(p)} />
          ))}
        </div>
        <Back onClick={() => (initialWay ? onCancel() : setWay(null))} />
      </div>
    );

  const q = query.trim().toLowerCase();
  const all = PROVIDERS.filter((p) => (way === "account" ? isPlan(p) && (!p.experimental || accounts?.some((a) => a.provider === p.value && a.status === "connected")) : p.needsKey));
  const shown = all.filter((p) => !q || p.label.toLowerCase().includes(q) || p.value.includes(q));
  return (
    <div className="add">
      <Steps at={2} title={way === "account" ? t("وين اشتراكك؟") : t("المفتاح من مين؟")} />
      {way === "key" && (
        <label className="add-find">
          <SearchIcon className="h-4 w-4 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown.length) setProvider(shown[0].value);
            }}
            placeholder={t("دوّر بين {0} مزوّد", { 0: all.length })}
            aria-label={t("دوّر بين {0} مزوّد", { 0: all.length })}
            dir={fieldDir(query)}
            autoFocus
          />
        </label>
      )}
      <div className="provs">
        {shown.map((p) => (
          <ProviderButton key={p.value} meta={p} onClick={() => setProvider(p.value)} />
        ))}
      </div>
      {shown.length === 0 && (
        <p className="py-4 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
          {t("ما لقيته. إذا بيحكي بصيغة OpenAI، اختار «مخصص».")}
        </p>
      )}
      <Back
        onClick={() => {
          if (initialWay) return onCancel();
          setWay(null);
          setQuery("");
        }}
      />
    </div>
  );
}

function ProviderButton({ meta, onClick }: { meta: ProviderMeta; onClick: () => void }) {
  return (
    <button type="button" className="prov" onClick={onClick} title={meta.hint}>
      <BrandMark provider={meta.value} className="h-[17px] w-[17px] shrink-0" />
      <span className="min-w-0 truncate">{meta.label}</span>
    </button>
  );
}

/** The third step: what opens the provider, then its models. */
function Connect({ meta, signIn, accounts, onAccount, onBack, onCreated }: { meta: ProviderMeta; /** With an account, where both are possible. */ signIn: boolean; accounts: AuthAccount[]; onAccount: (a: AuthAccount) => void; onBack: () => void; onCreated: (m: LlmModel) => void }) {
  const viaAccount = Boolean(meta.account || (meta.accountOptional && signIn));
  const [accountId, setAccountId] = useState(viaAccount ? (accounts[0]?.id ?? "") : "");
  const [connecting, setConnecting] = useState(viaAccount && accounts.length === 0);
  const [apiKey, setApiKey] = useState("");
  // AWS signs with a key pair, so it gets two fields that become one saved secret.
  const [aws, setAws] = useState({ id: "", secret: "" });
  const [baseUrl, setBaseUrl] = useState("");
  // Non-secret provider settings (region, api_version, project…).
  const [options, setOptions] = useState<Record<string, string>>({});
  const [found, setFound] = useState<Found>({ status: "idle" });
  const [picked, setPicked] = useState<DiscoveredModel | null>(null);
  const [typedId, setTypedId] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const url = baseUrl.trim() || meta.defaultBaseUrl || "";
  const hasUrl = Boolean(meta.needsBaseUrl || meta.baseUrlOptional);
  const secret = meta.credential === "aws" ? (aws.id.trim() && aws.secret.trim() ? JSON.stringify({ access_key_id: aws.id.trim(), secret_access_key: aws.secret.trim() }) : "") : apiKey.trim();
  const sent = useMemo(() => {
    const filled = Object.entries(options).filter(([, v]) => v.trim());
    return filled.length ? Object.fromEntries(filled.map(([k, v]) => [k, v.trim()])) : undefined;
  }, [options]);
  const asks = !viaAccount && Boolean(meta.needsKey || hasUrl || meta.options);
  const ready = viaAccount ? Boolean(accountId) : (!meta.needsKey || Boolean(secret)) && (!meta.needsBaseUrl || Boolean(url)) && (meta.options ?? []).every((o) => !o.required || (options[o.key] ?? "").trim());
  const modelId = picked?.id ?? typedId.trim();

  async function look(account = accountId) {
    setFound({ status: "loading" });
    setPicked(null);
    setError(null);
    try {
      const models = await discoverModels({
        provider: meta.value,
        apiKey: viaAccount ? undefined : secret || undefined,
        baseUrl: viaAccount || !hasUrl ? undefined : url || undefined,
        accountId: viaAccount ? account : undefined,
        options: sent,
      });
      setFound({ status: "done", models });
    } catch (e) {
      setFound({ status: "error", message: message(e) });
    }
  }
  // Nothing to fill in: its models come straight away. Once, on opening.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (viaAccount ? accountId : !meta.needsKey) void look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A different key or address: what was found with the old one goes. */
  const changed = () => {
    if (found.status !== "idle") setFound({ status: "idle" });
    setPicked(null);
  };

  async function save() {
    if (!modelId || saving) return;
    setSaving(true);
    setError(null);
    try {
      onCreated(
        await createModel({
          name: name.trim() || picked?.display_name || modelId,
          provider: meta.value,
          modelId,
          baseUrl: hasUrl ? url : undefined,
          apiKey: viaAccount ? undefined : secret || undefined,
          accountId: viaAccount ? accountId : undefined,
          options: sent,
        }),
      );
    } catch (e) {
      setError(message(e));
      setSaving(false);
    }
  }

  const listed = found.status !== "idle" && !connecting;
  const title = found.status === "done" ? t("أي موديل؟") : viaAccount ? t("سجّل دخول بـ {0}", { 0: meta.label }) : meta.needsKey ? t("حط مفتاح {0}", { 0: meta.label }) : meta.label;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (modelId) void save();
        else if (ready && found.status !== "loading") void look();
      }}
    >
      <Steps at={3} title={title} />
      {meta.hint && found.status !== "done" && (
        <p className="-mt-2 mb-3 max-w-[66ch] text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
          {meta.hint}
        </p>
      )}

      {viaAccount && (
        <div className="mb-3 flex flex-col gap-2">
          {accounts.length > 0 && !connecting && (
            <div className="flex flex-wrap gap-1.5">
              {accounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="tap tap-text tap-field"
                  aria-pressed={a.id === accountId}
                  onClick={() => {
                    setAccountId(a.id);
                    void look(a.id);
                  }}
                >
                  {a.id === accountId && <DrawnCheck className="h-3.5 w-3.5" />}
                  <bdi dir="ltr" className="truncate">
                    {accountLabel(a.provider, a.label)}
                  </bdi>
                </button>
              ))}
              {!meta.experimental && (
                <button type="button" className="tap tap-text" onClick={() => setConnecting(true)}>
                  <PlusIcon className="h-3.5 w-3.5" />
                  {t("حساب ثاني")}
                </button>
              )}
            </div>
          )}
          {connecting && (
            <ConnectAccount
              provider={meta.value}
              providerName={meta.value === "github_copilot" ? "GitHub" : meta.label}
              onCancel={() => (accounts.length ? setConnecting(false) : onBack())}
              onConnected={(account) => {
                setConnecting(false);
                onAccount(account);
                setAccountId(account.id);
                void look(account.id);
              }}
            />
          )}
        </div>
      )}

      {asks && (
        <div className="add-fields" data-small={found.status === "done"}>
          {hasUrl && (
            <Field label={meta.baseUrlLabel ?? "Base URL"}>
              <input
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  changed();
                }}
                placeholder={meta.defaultBaseUrl}
                className="input font-mono"
                dir="ltr"
              />
            </Field>
          )}
          {meta.needsKey && meta.credential === "aws" && (
            <>
              <Field label={t("معرّف مفتاح الوصول")}>
                <input
                  value={aws.id}
                  onChange={(e) => {
                    setAws((v) => ({ ...v, id: e.target.value }));
                    changed();
                  }}
                  placeholder="AKIA…"
                  className="input font-mono"
                  dir="ltr"
                  autoComplete="off"
                  autoFocus
                />
              </Field>
              <Field label={t("المفتاح السرّي")}>
                <input
                  value={aws.secret}
                  onChange={(e) => {
                    setAws((v) => ({ ...v, secret: e.target.value }));
                    changed();
                  }}
                  type="password"
                  className="input font-mono"
                  dir="ltr"
                  autoComplete="off"
                />
              </Field>
            </>
          )}
          {meta.needsKey && meta.credential === "json" && (
            <Field label={t("ملف حساب الخدمة (JSON)")}>
              <AutoTextarea
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  changed();
                }}
                rows={4}
                placeholder={'{ "type": "service_account", … }'}
                className="input resize-y font-mono text-xs"
                dir="ltr"
                spellCheck={false}
              />
            </Field>
          )}
          {meta.needsKey && !meta.credential && (
            <Field label={t("مفتاح API")}>
              <input
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  changed();
                }}
                type="password"
                placeholder={meta.keyPlaceholder ?? "…"}
                className="input font-mono"
                dir="ltr"
                autoComplete="off"
                autoFocus
              />
            </Field>
          )}
          {meta.options?.map((option) => (
            <Field key={option.key} label={option.label}>
              <input
                value={options[option.key] ?? ""}
                onChange={(e) => {
                  setOptions((prev) => ({ ...prev, [option.key]: e.target.value }));
                  changed();
                }}
                placeholder={option.placeholder}
                className="input font-mono"
                dir="ltr"
                autoComplete="off"
              />
            </Field>
          ))}
        </div>
      )}
      {asks && meta.needsKey && found.status !== "done" && (
        <p className="mt-2 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
          {t("بيتخزّن مشفّر بخزنة الجهاز، وما رح يظهر مرة ثانية.")}
        </p>
      )}

      {listed && (
        <div className="mt-3">
          <Pick
            found={found}
            picked={picked}
            onPick={(m) => {
              setPicked(m);
              setName(m.display_name);
              setError(null);
            }}
            typedId={typedId}
            onTypedId={setTypedId}
          />
        </div>
      )}
      {modelId && (
        <div className="appear mt-3">
          <Field label={t("اسم يظهرلك بالتطبيق")}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={modelId} className="input" dir={fieldDir(name)} />
          </Field>
        </div>
      )}
      <div className="mt-2">
        <ErrorText message={error} />
      </div>

      <Back onClick={onBack}>
        {(found.status === "done" || modelId) && !connecting ? (
          <Button type="submit" variant="accent" disabled={saving || !modelId}>
            {saving && <SpinnerIcon className="h-4 w-4" />}
            {saving ? t("عم يجرّبه برسالة…") : t("جرّبه واحفظه")}
          </Button>
        ) : (
          !connecting &&
          asks && (
            <Button type="submit" variant="accent" disabled={!ready || found.status === "loading"}>
              {found.status === "loading" && <SpinnerIcon className="h-4 w-4" />}
              {t("كمّل")}
            </Button>
          )
        )}
      </Back>
    </form>
  );
}

/** Which of its models. */
function Pick({ found, picked, onPick, typedId, onTypedId }: { found: Found; picked: DiscoveredModel | null; onPick: (m: DiscoveredModel) => void; typedId: string; onTypedId: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [cheapFirst, setCheapFirst] = useState(false);
  const models = found.status === "done" ? found.models : [];
  const priced = models.some((m) => describePrice(m.price));
  const q = query.trim().toLowerCase();
  const hits = q ? models.filter((m) => m.id.toLowerCase().includes(q) || m.display_name.toLowerCase().includes(q)) : models;
  const shown = (cheapFirst ? [...hits].sort((a, b) => priceRank(a.price) - priceRank(b.price)) : hits).slice(0, 120);

  if (found.status === "loading")
    return (
      <div className="flex flex-col gap-1.5" aria-hidden>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-11 !rounded-[10px]" />
        ))}
      </div>
    );
  if (found.status !== "done" || models.length === 0)
    return (
      <div className="flex flex-col gap-2">
        {found.status === "error" ? (
          <ErrorText message={found.message} />
        ) : (
          <p className="text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {t("المزوّد ما رجّع أي موديل. اكتب المعرّف يدوياً:")}
          </p>
        )}
        <input value={typedId} onChange={(e) => onTypedId(e.target.value)} placeholder={t("أو اكتب معرّف الموديل يدوياً")} aria-label={t("معرّف الموديل")} className="input font-mono" dir="ltr" />
      </div>
    );
  return (
    <>
      <div className="flex items-center gap-2">
        {models.length > 6 && (
          <label className="add-find !mb-1.5 flex-1">
            <SearchIcon className="h-4 w-4 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Enter here is for the list, not for saving.
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (shown.length) onPick(shown[0]);
              }}
              placeholder={t("ابحث بين {0} موديل…", { 0: models.length })}
              aria-label={t("ابحث بين {0} موديل…", { 0: models.length })}
              dir={fieldDir(query)}
            />
          </label>
        )}
        {priced && (
          <button type="button" className="tap tap-text ms-auto" aria-pressed={cheapFirst} onClick={() => setCheapFirst((v) => !v)}>
            {t("الأرخص أول")}
          </button>
        )}
      </div>
      <ul className="add-models" role="listbox" aria-label={t("الموديل")}>
        {shown.map((m) => (
          <li key={m.id} role="none">
            <button type="button" role="option" aria-selected={picked?.id === m.id} onClick={() => onPick(m)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate" dir="auto">
                  {m.display_name}
                </span>
                {m.display_name !== m.id && (
                  <span className="block truncate font-mono text-[11.5px]" style={{ color: "var(--color-ink-muted)" }} dir="ltr">
                    {m.id}
                  </span>
                )}
              </span>
              <PriceTag price={m.price} />
              {picked?.id === m.id && <DrawnCheck />}
            </button>
          </li>
        ))}
        {hits.length === 0 && (
          <li className="px-3 py-4 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
            {t("ما في نتائج لـ «{0}»", { 0: query })}
          </li>
        )}
      </ul>
      {priced && (
        <p className="mt-2 text-[12px]" style={{ color: "var(--color-ink-muted)" }}>
          {t("السعر لكل مليون توكن: اللي بتبعته / اللي بيكتبه. المليون ≈ ٧٥٠ ألف كلمة بالإنجليزي، وأقل بالعربي.")}
        </p>
      )}
    </>
  );
}
