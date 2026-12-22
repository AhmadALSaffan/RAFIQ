/**
 * Settings → Logs: what Rafiq and each MCP server wrote, without leaving the app.
 *
 * The agent sends only the tail of a file, already scrubbed of anything secret, so what is
 * on screen is safe to copy into a bug report. Filtering happens here, on the lines already
 * loaded; "more" asks the agent for a longer tail.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listLogs, readLog, quietly } from "../../lib/api";
import { canPickNatively, revealPath } from "../../lib/folders";
import type { LogInfo, LogOut } from "../../lib/types";
import { EmptyState } from "../../components/ui";
import { PickMenu } from "../../components/PickMenu";
import { CheckIcon, CopyIcon, FolderIcon, RefreshIcon, SearchIcon } from "../../components/Icons";
import { Section, ToggleRow } from "./controls";
import { locale, t } from "../../i18n";

const SHORT = 500;
const LONG = 5000;
const POLL_MS = 3000;

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });
}

/** Errors stand out, warnings a little; everything else stays quiet. */
function tone(line: string): string | undefined {
  if (/\b(error|exception|traceback|failed|fatal)\b/i.test(line)) return "var(--color-danger)";
  if (/\bwarn(ing)?\b/i.test(line)) return "var(--color-pending)";
  return undefined;
}

export function LogsSettings() {
  const [list, setList] = useState<LogInfo[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [log, setLog] = useState<LogOut | null>(null);
  const [lines, setLines] = useState(SHORT);
  const [filter, setFilter] = useState("");
  const [live, setLive] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [native, setNative] = useState(false);
  const body = useRef<HTMLPreElement>(null);
  const stick = useRef(true); // keep following the end unless the reader scrolled up

  useEffect(() => {
    void canPickNatively().then(setNative);
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const next = await listLogs();
      setList(next);
      setActive((current) => (current && next.some((l) => l.id === current) ? current : (next[0]?.id ?? null)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setList([]);
    }
  }, []);

  const load = useCallback(async () => {
    if (!active) return;
    try {
      setLog(await readLog(active, lines));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [active, lines]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  useEffect(() => {
    stick.current = true;
    void load();
  }, [load]);

  // Following a log live: re-read every few seconds, but only while the window is looked at.
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void quietly(() => load());
        void quietly(() => refreshList());
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [live, load, refreshList]);

  const shown = useMemo(() => {
    const all = log?.text ? log.text.split("\n") : [];
    const needle = filter.trim().toLowerCase();
    return needle ? all.filter((line) => line.toLowerCase().includes(needle)) : all;
  }, [log, filter]);

  useEffect(() => {
    const el = body.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(shown.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(t("ما قدرت أنسخ — حدّد النص وانسخه بإيدك."));
    }
  }

  const muted = { color: "var(--color-ink-muted)" };

  return (
    <Section
      title={t("السجلات")}
      action={
        <button
          type="button"
          className="tap"
          aria-label={t("حدّث")}
          title={t("حدّث")}
          onClick={() => {
            void refreshList();
            void load();
          }}
        >
          <RefreshIcon className="h-4 w-4" />
        </button>
      }
    >
      <ToggleRow
        label={t("تحديث تلقائي")}
        hint={t("المفاتيح والتوكنات وكلمات السر بتنخفى قبل ما توصل هون، فالسجل آمن تنسخه وتبعته مع أي مشكلة.")}
        checked={live}
        onChange={setLive}
      />

      {list !== null && list.length === 0 && (
        <EmptyState compact scene="settings" title={t("ما في سجلات لسا")} text={t("سجل رفيق بينكتب بالنسخة المثبّتة من التطبيق، وكل خادم MCP محلي بيكتب سجله أول ما يشتغل.")} />
      )}

      {list && list.length > 0 && (
        <div>
          <div className="set-log">
            <div className="set-log-head">
              <PickMenu
                label={t("السجلات")}
                value={active ?? ""}
                options={list.map((item) => ({ value: item.id, label: `${item.name} · ${bytes(item.size)}`, hint: when(item.modified) }))}
                onChange={(id) => {
                  setActive(id);
                  setLines(SHORT);
                  setFilter("");
                }}
              />
              <label className="work-find set-log-find">
                <SearchIcon className="h-4 w-4 shrink-0" />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("فلتر السطور…")} aria-label={t("فلتر السطور…")} />
              </label>
              <span className="set-note num shrink-0">
                {filter.trim()
                  ? t("{0} من {1} سطر", { 0: String(shown.length), 1: String(log?.lines ?? 0) })
                  : t("{0} سطر", { 0: String(log?.lines ?? 0) })}
              </span>
              <button type="button" className="tap" onClick={() => void copy()} disabled={!shown.length} aria-label={t("انسخ")} title={copied ? t("انتسخ") : t("انسخ")}>
                {copied ? <CheckIcon className="h-4 w-4" /> : <CopyIcon className="h-4 w-4" />}
              </button>
              {native && log && (
                <button type="button" className="tap" onClick={() => void revealPath(log.path)} aria-label={t("افتح المجلد")} title={t("افتح المجلد")}>
                  <FolderIcon className="h-4 w-4" />
                </button>
              )}
            </div>

            {log?.truncated && lines < LONG && !filter.trim() && (
              <button
                onClick={() => {
                  stick.current = false;
                  setLines(LONG);
                }}
                className="w-full py-1.5 text-[11px] transition-colors hover:bg-[var(--color-surface-2)]"
                style={muted}
              >
                {t("في سطور أقدم — اعرض آخر {0} سطر", { 0: String(LONG) })}
              </button>
            )}

            <pre
              ref={body}
              dir="ltr"
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              }}
              className="max-h-[60vh] min-h-40 overflow-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap"
              style={{ wordBreak: "break-word" }}
            >
              {log && !log.text && <span style={muted}>{t("السجل فاضي.")}</span>}
              {log && log.text && !shown.length && <span style={muted}>{t("ما في سطور فيها هالكلمة.")}</span>}
              {shown.map((line, i) => (
                <div key={i} style={{ color: tone(line) }}>
                  {line || " "}
                </div>
              ))}
            </pre>
          </div>
        </div>
      )}

      {error && (
        <p className="set-bad" role="alert">
          {error}
        </p>
      )}
    </Section>
  );
}
