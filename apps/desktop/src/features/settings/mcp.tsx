/**
 * MCP servers: a catalogue of ready-made ones the user just connects (a token, a folder,
 * or a sign-in page — never a command line), plus a custom form for anything else.
 */

import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { connectMcpServer, deleteMcpServer, getSettings, listMcpServers, logoutMcpServer, mcpRequirements, saveMcpServer, testMcpServer } from "../../lib/api";
import { MCP_CATEGORY_LABEL, MCP_PRESETS, presetById, REQUIREMENT_LABEL, REQUIREMENT_URL, type McpPreset } from "../../lib/mcpCatalog";
import type { McpRequirements, McpServer, McpServerInput, PermissionMode } from "../../lib/types";
import { openExternal } from "../../lib/links";
import { Button, EmptyState, Reveal, LoadFailed } from "../../components/ui";
import { AlertIcon, ChevronDownIcon, ExternalIcon, PlusIcon, SearchIcon, SpinnerIcon, XIcon } from "../../components/Icons";
import { PageDialog } from "../../components/PageDialog";
import { Segments } from "../../components/Segments";
import { SureButton } from "../../components/SureButton";
import { McpLogo } from "../../components/McpLogo";
import { FolderPicker } from "../../components/FolderPicker";
import { Hint, Section, Switch } from "./controls";
import { McpToolPermissions } from "./mcpPermissions";
import { t } from "../../i18n";
import { notifyFailed } from "../../lib/toast";

// ── Custom-server draft ─────────────────────────────────────────────────────────────────

type Draft = {
  id?: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string;
  url: string;
  secrets: { key: string; value: string; saved: boolean }[];
  enabled: boolean;
};

const EMPTY: Draft = { name: "", transport: "stdio", command: "", args: "", url: "", secrets: [], enabled: true };

function splitArgs(raw: string): string[] {
  return [...raw.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

function joinArgs(args: string[]): string {
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
}

function toDraft(server: McpServer): Draft {
  return {
    id: server.id,
    name: server.name,
    transport: server.transport,
    command: server.command ?? "",
    args: joinArgs(server.args),
    url: server.url ?? "",
    secrets: server.secret_keys.map((key) => ({ key, value: "", saved: true })),
    enabled: server.enabled,
  };
}

function toInput(draft: Draft): McpServerInput {
  const pairs = Object.fromEntries(draft.secrets.filter((s) => s.key.trim()).map((s) => [s.key.trim(), s.value]));
  return {
    name: draft.name.trim(),
    transport: draft.transport,
    command: draft.transport === "stdio" ? draft.command.trim() : null,
    args: draft.transport === "stdio" ? splitArgs(draft.args) : [],
    url: draft.transport === "http" ? draft.url.trim() : null,
    env: draft.transport === "stdio" ? pairs : {},
    headers: draft.transport === "http" ? pairs : {},
    enabled: draft.enabled,
    auth: "none",
    preset: null,
  };
}

/** What a preset becomes once the user filled its blanks. */
function presetInput(preset: McpPreset, values: Record<string, string>, param: string, enabled = true): McpServerInput {
  const args = preset.args ? splitArgs(preset.args).map((a) => (a === "{param}" ? param.trim() : a)) : [];
  const pairs = Object.fromEntries((preset.secrets ?? []).map((s) => [s.key, values[s.key] ?? ""]));
  return {
    name: preset.name,
    transport: preset.transport,
    command: preset.transport === "stdio" ? (preset.command ?? "") : null,
    args,
    url: preset.transport === "http" ? (preset.url ?? "") : null,
    env: preset.transport === "stdio" ? pairs : {},
    headers: preset.transport === "http" ? pairs : {},
    enabled,
    auth: preset.auth === "oauth" ? "oauth" : "none",
    preset: preset.id,
  };
}

/** The value a preset's `{param}` currently has on a saved server. */
function paramOf(preset: McpPreset, server: McpServer): string {
  if (!preset.args) return "";
  const index = splitArgs(preset.args).indexOf("{param}");
  return index >= 0 ? (server.args[index] ?? "") : "";
}

// ── Catalogue ───────────────────────────────────────────────────────────────────────────

function PresetPicker({ requirements, installed, onPick }: { requirements: McpRequirements | null; installed: Set<string>; onPick: (preset: McpPreset | null) => void }) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (p: McpPreset) => words.every((w) => `${p.id} ${p.name} ${p.blurb} ${MCP_CATEGORY_LABEL[p.category]}`.toLowerCase().includes(w));
  const groups = (Object.keys(MCP_CATEGORY_LABEL) as McpPreset["category"][]).map((c) => ({ c, items: MCP_PRESETS.filter((p) => p.category === c && matches(p)) })).filter((g) => g.items.length);
  const missing = requirements ? (Object.keys(REQUIREMENT_LABEL) as (keyof McpRequirements)[]).filter((k) => k !== "python" && k !== "node" && !requirements[k]) : [];
  return (
    <>
      <label className="add-find">
        <SearchIcon className="h-4 w-4 shrink-0" />
        <input value={query} onChange={(e) => setQuery(e.currentTarget.value)} placeholder={t("دوّر على خادم… (Figma، قاعدة بيانات، مهام)")} aria-label={t("اختار خادم")} autoFocus />
      </label>
      {missing.length > 0 && (
        <p className="set-note mb-2 flex flex-wrap items-center gap-x-2">
          <AlertIcon className="h-3.5 w-3.5 shrink-0" />
          {t("مش منزّل على جهازك:")}
          {missing.map((k) => (
            <a key={k} href={REQUIREMENT_URL[k]} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 underline underline-offset-2">
              {REQUIREMENT_LABEL[k]}
              <ExternalIcon className="h-3 w-3" />
            </a>
          ))}
        </p>
      )}
      {groups.length === 0 && <p className="set-note mb-3">{t("ما في خادم جاهز بهالاسم — فيك تضيفه بإيدك من «مخصص» تحت.")}</p>}
      {groups.map(({ c, items }) => (
        <div key={c} className="mb-4">
          <p className="mb-1.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>
            {MCP_CATEGORY_LABEL[c]}
          </p>
          <div className="provs" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(212px, 1fr))" }}>
            {items.map((p) => {
              const lacks = p.needs && requirements ? !requirements[p.needs] : false;
              const have = installed.has(p.id);
              return (
                <button key={p.id} type="button" className="prov prov-tall" onClick={() => onPick(p)} title={p.blurb}>
                  <McpLogo preset={p.id} className="h-[18px] w-[18px] shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate text-xs" style={{ color: have ? "var(--color-success)" : lacks ? "var(--color-danger)" : "var(--color-ink-muted)" }}>
                      {have
                        ? t("مضاف")
                        : lacks && p.needs
                          ? t("بدو {0}", { 0: REQUIREMENT_LABEL[p.needs] })
                          : p.auth === "oauth"
                            ? t("تسجيل دخول")
                            : p.auth === "token"
                              ? t("توكن")
                              : t("بدون مفتاح")}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <button type="button" className="prov prov-tall w-full" onClick={() => onPick(null)}>
        <PlusIcon className="h-[18px] w-[18px] shrink-0" />
        <span>
          <span className="block font-medium">{t("مخصص")}</span>
          <span className="block text-xs" style={{ color: "var(--color-ink-muted)" }}>
            {t("أي خادم تاني — اكتب الأمر أو الرابط بإيدك.")}
          </span>
        </span>
      </button>
    </>
  );
}

// ── Connecting a preset ─────────────────────────────────────────────────────────────────

type Stage = "form" | "saving" | "browser" | "testing" | "done" | "failed";

function PresetConnect({
  preset,
  existing,
  onClose,
  onDone,
}: {
  preset: McpPreset;
  /** Re-connecting an already saved server (new token, new folder…). */
  existing?: McpServer;
  onClose: () => void;
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [param, setParam] = useState(existing ? paramOf(preset, existing) : "");
  const [stage, setStage] = useState<Stage>("form");
  const [error, setError] = useState<string | null>(null);
  const [tools, setTools] = useState<number | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const secretsFilled = (preset.secrets ?? []).every((s) => s.optional || (values[s.key] ?? "").trim() || existing?.secret_keys.includes(s.key));
  const paramFilled = !preset.param || param.trim();

  async function watch(id: string) {
    // The browser step finishes on its own; watch the server until it connects or fails.
    for (let i = 0; i < 200 && alive.current; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const server = (await listMcpServers().catch(() => [])).find((s) => s.id === id);
      if (!server) {
        setStage("form");
        return;
      }
      if (server.status.connected) {
        setTools(server.status.tools.length);
        setStage("done");
        return;
      }
      if (server.status.error) {
        setError(server.status.error);
        setStage("failed");
        return;
      }
    }
  }

  async function connect() {
    setStage("saving");
    setError(null);
    try {
      // The server this panel was opened for may be gone by now (deleted from its card, or
      // a retry after the list changed): look it up again, and add it afresh if it isn't there.
      const current = (await listMcpServers().catch(() => [] as McpServer[])).find((s) => (existing ? s.id === existing.id : s.preset === preset.id));
      const saved = await saveMcpServer(presetInput(preset, values, param, current?.enabled ?? existing?.enabled ?? true), current?.id);
      if (preset.auth === "oauth") {
        const res = await connectMcpServer(saved.id);
        if (res.authorize_url) {
          setStage("browser");
          void openExternal(res.authorize_url);
          await watch(saved.id);
          return;
        }
        if (res.connected) {
          setStage("done");
          return;
        }
        throw new Error(res.error ?? t("ما قدرت أتصل بالخادم"));
      }
      setStage("testing");
      const tested = await testMcpServer(saved.id);
      setTools(tested.status.tools.length);
      setStage("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStage("failed");
    }
  }

  const busy = stage === "saving" || stage === "browser" || stage === "testing";

  return (
    <>
      <p className="set-note">
        {preset.blurb}{" "}
        <a href={preset.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline">
          {t("التوثيق")}
          <ExternalIcon className="h-3 w-3" />
        </a>
      </p>

      {stage === "form" || stage === "failed" || stage === "saving" ? (
        <div className="mt-3 flex flex-col gap-3">
          {preset.note && <Hint>{preset.note}</Hint>}
          {preset.auth === "oauth" && (
            <Hint>{t("بيفتح صفحة تسجيل دخول {0} بمتصفحك. لما توافق، بيرجع لرفيق لحاله — ما في توكن تنسخه.", { 0: preset.name })}</Hint>
          )}
          {(preset.secrets ?? []).map((field) => (
            <label key={field.key} className="flex flex-col gap-1">
              <span className="flex items-center justify-between text-xs font-medium">
                {field.label}
                {field.url && (
                  <a href={field.url} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 font-normal underline-offset-2 hover:underline" style={{ color: "var(--color-ink)" }}>
                    {t("أنشئ واحد")}
                    <ExternalIcon className="h-3 w-3" />
                  </a>
                )}
              </span>
              <input
                type="password"
                value={values[field.key] ?? ""}
                onChange={(e) => setValues({ ...values, [field.key]: e.currentTarget.value })}
                placeholder={existing?.secret_keys.includes(field.key) ? t("محفوظ — اتركه فاضي ليضل") : ""}
                className="input font-mono text-xs"
                dir="ltr"
                autoComplete="off"
              />
              {field.help && (
                <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  {field.help}
                </span>
              )}
            </label>
          ))}
          {preset.param && (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium">{preset.param.label}</span>
              {preset.param.kind === "folder" ? (
                <FolderPicker value={param} onChange={setParam} />
              ) : (
                <input value={param} onChange={(e) => setParam(e.currentTarget.value)} placeholder={preset.param.placeholder} className="input font-mono text-xs" dir="ltr" />
              )}
              {preset.param.help && (
                <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  {preset.param.help}
                </span>
              )}
            </div>
          )}
          {error && (
            <p className="flex items-start gap-1.5 text-xs" style={{ color: "var(--color-danger)" }}>
              <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t("إلغاء")}
            </Button>
            <Button onClick={() => void connect()} disabled={busy || !secretsFilled || !paramFilled}>
              {stage === "saving" ? <SpinnerIcon className="h-4 w-4" /> : null}
              {preset.auth === "oauth" ? t("سجّل دخول وشبّك") : t("شبّك")}
            </Button>
          </div>
        </div>
      ) : stage === "browser" ? (
        <div className="mt-3 flex items-center gap-3 rounded-xl px-3 py-3 text-sm" style={{ background: "var(--color-surface-2)" }}>
          <SpinnerIcon className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
          <span>
            {t("كمّل تسجيل الدخول بالمتصفح…")}
            <span className="block text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {t("ما انفتح شي؟")}{" "}
              <button onClick={() => void connect()} className="underline underline-offset-2">
                {t("جرّب من جديد")}
              </button>
            </span>
          </span>
        </div>
      ) : stage === "testing" ? (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <SpinnerIcon className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
          {t("عم يتصل…")}
        </p>
      ) : (
        <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 flex items-center justify-between gap-3">
          <p className="text-sm font-medium" style={{ color: "var(--color-success)" }}>
            {tools !== null ? t("اتصل ✓ — {0} أداة صارت جاهزة", { 0: tools }) : t("اتصل ✓")}
          </p>
          <Button onClick={onDone}>{t("تمام")}</Button>
        </motion.div>
      )}
    </>
  );
}

// ── The section ─────────────────────────────────────────────────────────────────────────

export function McpSettings() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<{ preset: McpPreset; existing?: McpServer } | null>(null);
  const [requirements, setRequirements] = useState<McpRequirements | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The global "MCP tools" permission — what a server's unset permissions fall back to.
  const [globalMode, setGlobalMode] = useState<PermissionMode>("ask");

  const [loadError, setLoadError] = useState<Error | null>(null);
  const load = () => {
    setLoadError(null);
    return listMcpServers().then(setServers).catch(setLoadError);
  };
  useEffect(() => {
    void load();
    mcpRequirements()
      .then(setRequirements)
      .catch(() => setRequirements(null));
    getSettings()
      .then((s) => setGlobalMode(s.permissions.mcp ?? "ask"))
      .catch(() => undefined);
  }, []);

  async function test(id: string) {
    setBusy(id);
    setErrors((e) => ({ ...e, [id]: "" }));
    try {
      const updated = await testMcpServer(id);
      setServers((list) => list.map((s) => (s.id === id ? updated : s)));
    } catch (err) {
      setErrors((e) => ({ ...e, [id]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!draft) return;
    setBusy("form");
    try {
      const saved = await saveMcpServer(toInput(draft), draft.id);
      setDraft(null);
      await load();
      void test(saved.id);
    } catch (err) {
      setErrors((e) => ({ ...e, form: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  }

  async function toggle(server: McpServer, enabled: boolean) {
    const preset = presetById(server.preset);
    const input: McpServerInput = preset
      ? { ...presetInput(preset, {}, paramOf(preset, server), enabled), env: Object.fromEntries(server.secret_keys.map((k) => [k, ""])), headers: {} }
      : toInput({ ...toDraft(server), enabled });
    if (preset && preset.transport === "http") {
      input.headers = Object.fromEntries(server.secret_keys.map((k) => [k, ""]));
      input.env = {};
    }
    const updated = await saveMcpServer(input, server.id);
    setServers((list) => list.map((s) => (s.id === server.id ? updated : s)));
  }

  async function remove(id: string) {
    setServers((list) => list.filter((s) => s.id !== id));
    setConnecting((open) => (open?.existing?.id === id ? null : open));
    await deleteMcpServer(id).catch((e) => {
      notifyFailed(t("ما قدرت أحذف"), e);
      void load();
    });
  }

  async function logout(server: McpServer) {
    const updated = await logoutMcpServer(server.id).catch(() => server);
    setServers((list) => list.map((s) => (s.id === server.id ? updated : s)));
  }

  const installed = new Set(servers.map((s) => s.preset).filter((p): p is string => Boolean(p)));
  const closeConnect = () => {
    setConnecting(null);
    void load();
  };

  return (
    <Section
      title={t("خوادم MCP")}
      action={
        <button type="button" className="tap tap-text tap-field" onClick={() => setPicking(true)}>
          <PlusIcon className="h-4 w-4" />
          {t("أضف خادم")}
        </button>
      }
    >
      <Hint>
        {t("اربط خدماتك (GitHub، Notion، Linear، قواعد بيانات…) وأدواتها بتصير متاحة للوكيل بالمحادثات والمهام، وكل استدعاء بيمرّ من صلاحية «أدوات MCP». التوكنات وتسجيلات الدخول بتنحفظ بـ Windows Credential Manager.")}
      </Hint>

      <PageDialog open={picking} onClose={() => setPicking(false)} title={t("اختار خادم")}>
        <PresetPicker
          requirements={requirements}
          installed={installed}
          onPick={(preset) => {
            setPicking(false);
            if (preset) setConnecting({ preset, existing: servers.find((s) => s.preset === preset.id) });
            else setDraft({ ...EMPTY });
          }}
        />
      </PageDialog>

      <PageDialog open={connecting !== null} onClose={closeConnect} title={connecting?.preset.name ?? ""} width={520}>
        {connecting && <PresetConnect key={connecting.preset.id + (connecting.existing?.id ?? "")} preset={connecting.preset} existing={connecting.existing} onClose={closeConnect} onDone={closeConnect} />}
      </PageDialog>

      <PageDialog open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? draft.name || t("مخصص") : t("مخصص")} width={620}>
        {draft && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })}
                placeholder={t("اسم الخادم (مثلاً: github)")}
                aria-label={t("اسم الخادم (مثلاً: github)")}
                className="input min-w-0 flex-1"
                dir="auto"
              />
              <div className="w-44">
                <Segments
                  label={t("نوع الخادم")}
                  value={draft.transport}
                  options={[
                    { id: "stdio", label: t("أمر محلي") },
                    { id: "http", label: "HTTP" },
                  ]}
                  onChange={(transport) => setDraft({ ...draft, transport })}
                />
              </div>
            </div>
            {draft.transport === "stdio" ? (
              <div>
                <div className="flex gap-2" dir="ltr">
                  <input value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.currentTarget.value })} placeholder="npx" className="input w-32 font-mono text-xs" />
                  <input
                    value={draft.args}
                    onChange={(e) => setDraft({ ...draft, args: e.currentTarget.value })}
                    placeholder="-y @modelcontextprotocol/server-filesystem C:\Projects"
                    className="input min-w-0 flex-1 font-mono text-xs"
                  />
                </div>
                <Hint>{t("الأمر والمعاملات متل ما بتكتبهم بالطرفية. المسافات جوّا معامل حطها بين \" \".")}</Hint>
              </div>
            ) : (
              <input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.currentTarget.value })} placeholder="https://example.com/mcp" className="input w-full font-mono text-xs" dir="ltr" />
            )}

            <div>
              <div className="flex items-center justify-between">
                <p className="set-note">{draft.transport === "stdio" ? t("متغيّرات البيئة (سرّية)") : t("ترويسات HTTP (سرّية)")}</p>
                <button type="button" className="tap tap-text" onClick={() => setDraft({ ...draft, secrets: [...draft.secrets, { key: "", value: "", saved: false }] })}>
                  <PlusIcon className="h-3.5 w-3.5" />
                  {t("أضف قيمة")}
                </button>
              </div>
              {draft.secrets.map((row, i) => (
                <div key={i} className="mt-1.5 flex items-center gap-2" dir="ltr">
                  <input
                    value={row.key}
                    onChange={(e) => setDraft({ ...draft, secrets: draft.secrets.map((s, j) => (j === i ? { ...s, key: e.currentTarget.value } : s)) })}
                    placeholder={draft.transport === "stdio" ? "GITHUB_TOKEN" : "Authorization"}
                    className="input w-44 font-mono text-xs"
                  />
                  <input
                    type="password"
                    value={row.value}
                    onChange={(e) => setDraft({ ...draft, secrets: draft.secrets.map((s, j) => (j === i ? { ...s, value: e.currentTarget.value } : s)) })}
                    placeholder={row.saved ? t("محفوظ — اتركه فاضي ليضل") : t("القيمة")}
                    className="input min-w-0 flex-1 font-mono text-xs"
                  />
                  <button type="button" className="tap" onClick={() => setDraft({ ...draft, secrets: draft.secrets.filter((_, j) => j !== i) })} aria-label={t("احذف")} title={t("احذف")}>
                    <XIcon className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            {errors.form && (
              <p className="set-bad" role="alert">
                {errors.form}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)}>
                {t("إلغاء")}
              </Button>
              <Button onClick={save} disabled={busy === "form" || !draft.name.trim() || (draft.transport === "stdio" ? !draft.command.trim() : !draft.url.trim())}>
                {busy === "form" ? t("عم يحفظ…") : t("احفظ واختبر")}
              </Button>
            </div>
          </div>
        )}
      </PageDialog>

      {loadError && <LoadFailed className="mb-3" text={t("ما قدرت أحمّل خوادم MCP.")} error={loadError} onRetry={() => void load()} />}
      {servers.length === 0 && !loadError && (
        <EmptyState
          compact
          scene="connect"
          text={t("ما في خوادم بعد. الخوادم بتوصّل رفيق بخدماتك (GitHub، Notion، Figma…) ليشتغل فيها. اختار وحدة من القائمة وسجّل دخول بضغطة.")}
          action={<Button onClick={() => setPicking(true)}>{t("أضف خادم")}</Button>}
        />
      )}

      {servers.length > 0 && (
        <ul className="set-agents">
          {servers.map((server, i) => {
            const preset = presetById(server.preset);
            const needsLogin = server.auth === "oauth" && !server.authorized;
            const error = errors[server.id] || server.status.error;
            const isOpen = open === server.id;
            const n = server.status.tools.length;
            return (
              <li key={server.id} className="agent" data-open={isOpen} style={{ ["--i" as string]: Math.min(i, 10) }}>
                <div className="flex items-center">
                  <button type="button" className="agent-line min-w-0 flex-1" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : server.id)}>
                    <span className="agent-logo">
                      <McpLogo preset={server.preset} className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold leading-snug">
                        <bdi>{server.name}</bdi>
                      </span>
                      <span className="block truncate text-[12.5px]" style={{ color: server.status.connected && !needsLogin ? "var(--color-success)" : "var(--color-ink-muted)" }}>
                        {busy === server.id
                          ? t("عم يتصل…")
                          : needsLogin
                            ? t("بده تسجيل دخول")
                            : error
                              ? t("ما اتصل")
                              : server.status.connected
                                ? n >= 2 && n <= 10
                                  ? t("متصل · {0} أدوات", { 0: n })
                                  : t("متصل · {0} أداة", { 0: n })
                                : t("بيتصل أول ما رفيق يحتاجه")}
                      </span>
                    </span>
                    {busy === server.id && <SpinnerIcon className="h-4 w-4 shrink-0" />}
                    <ChevronDownIcon className="agent-chev" />
                  </button>
                  <span className="px-3">
                    <Switch checked={server.enabled} onChange={(on) => void toggle(server, on)} label={t("مفعّل")} />
                  </span>
                </div>
                {(needsLogin || error) && busy !== server.id && (
                  <div className="agent-warn" role="status">
                    <span className="min-w-40 flex-1" dir="auto">
                      {needsLogin ? t("سجّل دخول مرة وحدة ليقدر رفيق يستعمله.") : error}
                    </span>
                    <button type="button" className="tap tap-m tap-text tap-field" onClick={() => (needsLogin && preset ? setConnecting({ preset, existing: server }) : void test(server.id))}>
                      {needsLogin ? t("سجّل دخول") : t("جرّب كمان مرة")}
                    </button>
                  </div>
                )}
                <Reveal open={isOpen}>
                  <div className="agent-set">
                    {!preset && (
                      <p className="truncate pb-1 font-mono text-xs" style={{ color: "var(--color-ink-muted)" }}>
                        <bdi dir="ltr">{server.transport === "stdio" ? `${server.command ?? ""} ${joinArgs(server.args)}` : server.url}</bdi>
                      </p>
                    )}
                    <McpToolPermissions server={server} globalMode={globalMode} onSaved={(updated) => setServers((list) => list.map((s) => (s.id === updated.id ? updated : s)))} />
                    <div className="agent-row">
                      {!needsLogin && (
                        <button type="button" className="tap tap-text" onClick={() => void test(server.id)} disabled={busy === server.id}>
                          {t("اختبر")}
                        </button>
                      )}
                      {!preset ? (
                        <button type="button" className="tap tap-text" onClick={() => setDraft(toDraft(server))}>
                          {t("عدّل")}
                        </button>
                      ) : (
                        (preset.auth !== "none" || preset.param) &&
                        !needsLogin && (
                          <button type="button" className="tap tap-text" onClick={() => setConnecting({ preset, existing: server })}>
                            {preset.auth === "oauth" ? t("أعد الربط") : preset.auth === "token" ? t("غيّر التوكن") : t("عدّل")}
                          </button>
                        )
                      )}
                      {server.auth === "oauth" && server.authorized && (
                        <button type="button" className="tap tap-text" onClick={() => void logout(server)}>
                          {t("فكّ الربط")}
                        </button>
                      )}
                      <span className="flex-1" />
                      <SureButton className="tap" label={t("احذف")} onSure={() => void remove(server.id)} />
                    </div>
                  </div>
                </Reveal>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
