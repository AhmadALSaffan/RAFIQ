/**
 * What the models cost, the limits that stop them, and the report to send when something
 * goes wrong.
 *
 * Prices come from the provider's own token rates, so a model with no published price
 * shows its tokens and no dollars — never a made-up number.
 */

import { DonutChart } from "../../components/arc/donut-chart/donut-chart";
import { UsageMeter } from "../../components/arc/usage-meter/usage-meter";
import { useCallback, useEffect, useState } from "react";
import { exportUsage, getDiagnostics, getUsage, getUsageSources, saveWorkspace } from "../../lib/api";
import { refreshWorkspaces, useWorkspaces } from "../../lib/workspace";
import { BudgetMeter, money } from "../../components/BudgetMeter";
import type { AppSettings, UsageByModel, UsageSource, UsageSummary } from "../../lib/types";
import { LoadFailed } from "../../components/ui";
import { PickMenu } from "../../components/PickMenu";
import { DollarField } from "./DollarField";
import { DownloadIcon, RefreshIcon } from "../../components/Icons";
import { saveTextFile } from "../../components/ChatCommands";
import { Card, Row, Section, ToggleRow } from "./controls";
import { BigNumber } from "../../components/brand";
import { t } from "../../i18n";
import { notifyFailed } from "../../lib/toast";

type Persist = (next: AppSettings) => void;

function tokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1000)}K`;
  return String(value);
}

/** A day as YYYY-MM-DD in the user's own time zone. */
function isoDay(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/**
 * Every call as a spreadsheet: a day range, one model, one chat or task. The file has one
 * row per call (when, which model, what for, tokens, cost), so the user can total it any
 * way they like.
 */
function UsageExport({ models }: { models: UsageByModel[] }) {
  const today = isoDay(new Date());
  const [since, setSince] = useState(isoDay(new Date(Date.now() - 29 * 86_400_000)));
  const [until, setUntil] = useState(today);
  const [modelRef, setModelRef] = useState("");
  const [source, setSource] = useState("");
  const [sources, setSources] = useState<UsageSource[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getUsageSources({ since, until })
      .then((list) => {
        if (!alive) return;
        setSources(list);
        // A chat outside the new range has nothing to export.
        setSource((current) => (list.some((s) => s.id === current) ? current : ""));
      })
      .catch(() => alive && setSources([]));
    return () => {
      alive = false;
    };
  }, [since, until]);

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const text = await exportUsage({ since, until, modelRef: modelRef || undefined, source: source || undefined });
      const calls = Math.max(0, text.trim().split("\n").length - 1);
      if (calls === 0) {
        setNote(t("ما في استدعاءات بهالفترة."));
        return;
      }
      const path = await saveTextFile(`rafiq-usage-${since}-${until}.csv`, text, "csv");
      if (path) setNote(t("انحفظ: {0}", { 0: path }));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const named = models.filter((m) => m.model_ref);
  return (
    <Row
      label={t("صدّر الاستهلاك")}
      hint={note ?? t("ملف CSV فيه كل طلب لحاله: الوقت، النموذج، المحادثة أو المهمة، التوكنات والكلفة. بيفتح بـ Excel أو Google Sheets.")}
      below={
        <div className="set-export">
          <input type="date" value={since} max={until} onChange={(e) => setSince(e.target.value)} aria-label={t("من يوم")} title={t("من يوم")} className="input" dir="ltr" />
          <input type="date" value={until} min={since} max={today} onChange={(e) => setUntil(e.target.value)} aria-label={t("لـ يوم")} title={t("لـ يوم")} className="input" dir="ltr" />
          <PickMenu label={t("النموذج")} value={modelRef} options={[{ value: "", label: t("كل النماذج") }, ...named.map((m) => ({ value: m.model_ref!, label: m.name }))]} onChange={setModelRef} />
          <PickMenu
            label={t("المحادثة أو المهمة")}
            value={source}
            options={[{ value: "", label: t("كل المحادثات والمهام") }, ...sources.map((s) => ({ value: s.id, label: `${s.kind === "task" ? t("مهمة: {0}", { 0: s.title }) : s.title} · ${money(s.cost_usd)}` }))]}
            onChange={setSource}
          />
        </div>
      }
    >
      <button type="button" className="tap tap-text tap-field" onClick={() => void save()} disabled={busy || !since || !until}>
        <DownloadIcon className="h-4 w-4" />
        {t("صدّر CSV")}
      </button>
    </Row>
  );
}

/** The four biggest spenders, the rest folded into one, for the usage meter. */
function topModels(models: UsageByModel[]) {
  const sorted = [...models].filter((m) => m.cost_usd > 0).sort((a, b) => b.cost_usd - a.cost_usd);
  const top = sorted.slice(0, 3).map((m) => ({ id: `${m.model_ref ?? ""}${m.name}`, label: m.name, value: m.cost_usd }));
  const rest = sorted.slice(3).reduce((sum, m) => sum + m.cost_usd, 0);
  return rest > 0 ? [...top, { id: "rest", label: t("غيرها"), value: rest }] : top;
}

export function UsageSettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { all: workspaces } = useWorkspaces();

  const load = useCallback(() => {
    setLoadError(null);
    getUsage(30).then(setSummary).catch(setLoadError);
  }, []);

  useEffect(load, [load]);

  async function exportReport() {
    setBusy(true);
    try {
      const report = await getDiagnostics();
      const name = `rafiq-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      const path = await saveTextFile(name, JSON.stringify(report, null, 2), "json");
      setSaved(path);
    } catch {
      setSaved(null);
    } finally {
      setBusy(false);
    }
  }

  const peak = Math.max(1, ...(summary?.by_day ?? []).map((d) => d.cost_usd));

  async function setWorkspaceBudget(id: string, daily: number) {
    const w = workspaces.find((x) => x.id === id);
    if (!w) return;
    await saveWorkspace(
      { name: w.name, working_dir: w.working_dir, model_id: w.model_id, instructions: w.instructions, color: w.color, daily_budget_usd: daily || null },
      id,
    ).catch((e) => notifyFailed(t("ما قدرت أحفظها"), e));
    await refreshWorkspaces();
    load();
  }

  return (
    <Section
      title={t("الاستهلاك")}
      action={
        <button type="button" className="tap" onClick={load} aria-label={t("حدّث")} title={t("حدّث")}>
          <RefreshIcon className="h-4 w-4" />
        </button>
      }
    >
      {loadError && <LoadFailed className="mb-2" text={t("ما قدرت أحمّل الاستهلاك.")} error={loadError} onRetry={load} />}
      <div>
        <div className="spent">
          <p>
            <BigNumber value={summary?.today_usd ?? 0} decimals={2} prefix="$" size={34} />
            <span>{t("اليوم")}</span>
          </p>
          <p>
            <BigNumber value={summary?.month_usd ?? 0} decimals={2} prefix="$" size={34} />
            <span>{t("هالشهر")}</span>
          </p>
          <p>
            <span className="num spent-n">{tokens(summary?.total_tokens ?? 0)}</span>
            <span>{t("توكنات (٣٠ يوم)")}</span>
          </p>
          {summary && summary.by_day.length > 1 && (
            <div className="spent-days" dir="ltr" aria-hidden>
              {summary.by_day.map((day) => (
                <i key={day.date} title={`${day.date} · ${money(day.cost_usd)}`} style={{ height: `${Math.max(4, (day.cost_usd / peak) * 100)}%` }} />
              ))}
            </div>
          )}
        </div>
      </div>

      <Row label={t("حد يومي وشهري")} hint={t("لما توصل الحد، رفيق بيوقف يبعت للمزوّد لحد ما يبلش يوم (أو شهر) جديد أو تغيّر الرقم. صفر = بلا حد.")}>
        <DollarField label={t("حد يومي")} short={t("اليوم")} value={settings.daily_budget_usd ?? 0} onCommit={(daily_budget_usd) => persist({ ...settings, daily_budget_usd })} />
        <DollarField label={t("حد شهري")} short={t("الشهر")} value={settings.monthly_budget_usd ?? 0} onCommit={(monthly_budget_usd) => persist({ ...settings, monthly_budget_usd })} />
      </Row>

      {summary?.by_workspace && summary.by_workspace.length > 0 && (
        <Row
          label={t("حد لكل مساحة عمل")}
          hint={t("فوق الحد العام: كل مساحة إلها مصروفها اليومي. لما توصل حدها، محادثاتها ومهامها بتوقف لبكرا والباقي بيكمّل.")}
          below={
            <ul className="set-list">
              {summary.by_workspace.map((w) => (
                <li key={w.id} className="!py-1.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: w.color ?? "var(--color-ink-muted)" }} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="truncate">
                      <bdi>{w.name}</bdi>
                    </p>
                    <BudgetMeter spent={w.today_usd} limit={w.daily_budget_usd} className="max-w-72" />
                  </div>
                  <DollarField label={t("حد يومي")} value={w.daily_budget_usd ?? 0} onCommit={(n) => void setWorkspaceBudget(w.id, n)} />
                </li>
              ))}
            </ul>
          }
        />
      )}

      <ToggleRow
        label={t("توفير التوكنز")}
        hint={t("بيبعت أسماء المهارات بس بدل وصف كل وحدة — بيوفّر آلاف الأحرف بكل رسالة. هاد الافتراضي للمحادثات الجديدة، وكل محادثة بتقدر تغيّره من /إعدادات.")}
        checked={settings.token_saver}
        onChange={(token_saver) => persist({ ...settings, token_saver })}
      />

      {/* Where the money went: split by model, and against the month's limit when there is one. */}
      {summary && summary.by_model.length > 0 && (
        <Card>
          <p className="set-name">{t("التكلفة حسب النموذج")}</p>
          <div className="spent-models">
            {summary.by_model.some((m) => m.cost_usd > 0) && (
              <div className="spent-ring">
                <DonutChart
                  label={t("التكلفة حسب النموذج")}
                  data={summary.by_model.filter((m) => m.cost_usd > 0).map((m) => ({ key: `${m.model_ref ?? ""}${m.name}`, label: m.name, value: m.cost_usd }))}
                  formatValue={money}
                  size={168}
                  thickness={20}
                />
              </div>
            )}
            <ul>
              {summary.by_model.map((m) => (
                <li key={`${m.model_ref ?? ""}${m.name}`} title={m.cached_tokens > 0 ? t("{0} من الكاش", { 0: tokens(m.cached_tokens) }) : undefined}>
                  <span className="min-w-0 flex-1 truncate">
                    <bdi>{m.name}</bdi>
                  </span>
                  <span className="set-note num shrink-0">{t("{0} طلب · {1} توكن", { 0: String(m.calls), 1: tokens(m.prompt_tokens + m.completion_tokens) })}</span>
                  <span className="num w-20 shrink-0 text-end font-semibold">{money(m.cost_usd)}</span>
                </li>
              ))}
            </ul>
          </div>
          {(settings.monthly_budget_usd ?? 0) > 0 && (
            <div className="mt-4">
              <UsageMeter label={t("حد الشهر")} limit={settings.monthly_budget_usd ?? 0} unit="$" decimals={2} segments={topModels(summary.by_model)} />
            </div>
          )}
        </Card>
      )}

      <UsageExport models={summary?.by_model ?? []} />

      <Row label={t("تقرير للمشاكل")} hint={saved ? t("انحفظ: {0}", { 0: saved }) : t("ملف فيه نسخة التطبيق وإعداداتك وأسماء النماذج — بلا مفاتيح ولا محتوى محادثاتك.")}>
        <button type="button" className="tap tap-text tap-field" onClick={() => void exportReport()} disabled={busy}>
          <DownloadIcon className="h-4 w-4" />
          {t("احفظ التقرير")}
        </button>
      </Row>
    </Section>
  );
}
