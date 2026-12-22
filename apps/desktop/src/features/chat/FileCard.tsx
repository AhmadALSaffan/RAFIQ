/** A file the model made: what it is, its first lines, and a button that saves a copy
 *  wherever the user likes. While it's still being written the card is already there. */

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, DownloadIcon, FolderIcon } from "../../components/Icons";
import { formatSize } from "../../components/Attachments";
import { notifyFailed } from "../../lib/toast";
import { revealPath } from "../../lib/folders";
import { canReveal, saveCopy } from "../../lib/saveFile";
import { t } from "../../i18n";
import type { Making } from "./draft";
import { previewOf, type Peek } from "./filePreview";
import type { ToolPart } from "./work";

export const FILE_COLORS: Record<string, string> = { xlsx: "#1d6f42", csv: "#1d6f42", docx: "#2b579a", pptx: "#b7472a", pdf: "#a4262c", html: "#a8500f", json: "#5b4b8a", js: "#5b4b8a", ts: "#5b4b8a", py: "#5b4b8a", css: "#5b4b8a" };

export const extOf = (path: string) => /\.([a-z0-9]{1,5})$/i.exec(path)?.[1].toLowerCase() ?? "";

function kindOf(ext: string): string {
  if (ext === "xlsx" || ext === "csv") return t("جدول");
  if (ext === "docx") return t("مستند Word");
  if (ext === "pptx") return t("عرض PowerPoint");
  if (ext === "html") return t("صفحة ويب");
  if (["", "txt", "md", "log"].includes(ext)) return t("ملف نصي");
  return t("ملف");
}

/** Rows shown before asking for the rest. */
const FIRST = 3;

function Look({ peek }: { peek: Peek }) {
  const [all, setAll] = useState(false);
  const rows = all ? peek.rows : peek.rows.slice(0, FIRST);
  const more = peek.total - rows.length;
  if (!rows.length && !peek.head) return null;
  const cells = (row: string[], key: React.Key, style?: React.CSSProperties) => (
    <div key={key} className="num grid gap-3 py-[3px]" style={{ gridTemplateColumns: `minmax(0, 1.6fr) repeat(${Math.max(0, peek.columns - 1)}, minmax(0, 1fr))`, ...style }}>
      {Array.from({ length: peek.columns }, (_, i) => (
        <span key={i} className={`truncate ${i ? "text-end" : ""}`} title={row[i]}>
          <bdi>{row[i] ?? ""}</bdi>
        </span>
      ))}
    </div>
  );
  return (
    <div className={`border-t px-[15px] pb-2 pt-1.5 text-[13.5px] ${all ? "max-h-72 overflow-y-auto" : ""} ${peek.code ? "font-mono text-xs" : ""}`} style={{ borderColor: "var(--color-border)" }} dir={peek.code ? "ltr" : undefined}>
      {peek.head && cells(peek.head, "head", { color: "var(--color-ink-muted)", fontSize: 12.5 })}
      {rows.map((row, i) =>
        peek.columns > 1 ? (
          cells(row, i)
        ) : (
          <div key={i} className="truncate py-[2px]" dir={peek.code ? "ltr" : "auto"}>
            {row[0]}
          </div>
        ),
      )}
      {!all && more > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-0.5 text-[12.5px] hover:underline" style={{ color: "var(--color-ink-muted)", fontFamily: "var(--font-sans)" }}>
          {t("وكمان {0} سطر", { 0: more })}
        </button>
      )}
    </div>
  );
}

export const FileCard = memo(function FileCard({ part, making, waiting = false, now = false }: { part: ToolPart | null; making: Making | null; /** Written, once the user says yes. */ waiting?: boolean; /** The one being written at the moment: the orb works on it. */ now?: boolean }) {
  const file = part?.file;
  const path = file?.path ?? (typeof part?.args?.path === "string" ? part.args.path : making?.path) ?? "";
  const name = path.replace(/\\/g, "/").split("/").pop() || path;
  const ext = extOf(name);
  const peek = useMemo(() => (part ? previewOf(part.tool, part.args ?? {}, ext) : null), [part, ext]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function save() {
    if (!file || busy) return;
    setBusy(true);
    try {
      if (!(await saveCopy(file.dir, file.path))) return;
      setSaved(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setSaved(false), 1700);
    } catch (e) {
      notifyFailed(t("ما قدرت أنزّل الملف"), e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="file-card appear" data-making={now && !file && !waiting}>
      <div className="flex items-center gap-[11px] p-2.5">
        <span className="file-badge" style={{ ["--badge" as string]: FILE_COLORS[ext] ?? "#4b5a6b" }} data-orb={now && !file && !waiting ? "file" : undefined} aria-hidden>
          {(ext || "txt").toUpperCase().slice(0, 4)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-semibold leading-normal" title={path}>
            <bdi>{name}</bdi>
          </span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--color-ink-muted)" }}>
            {file ? `${kindOf(ext)} · ${formatSize(file.size)}` : waiting ? t("ناطر موافقتك…") : t("عم ينكتب…")}
          </span>
        </span>
        {file && canReveal() && (
          <button
            type="button"
            className="tap"
            onClick={() => void revealPath(`${file.dir}\\${file.path}`.replace(/\//g, "\\")).then((ok) => !ok && notifyFailed(t("ما لقيت الملف."), null))}
            aria-label={t("شوفه بمجلده")}
            title={t("شوفه بمجلده")}
          >
            <FolderIcon className="h-[17px] w-[17px]" />
          </button>
        )}
        {file && (
          <button type="button" className="tap tap-text tap-field shrink-0 font-medium" onClick={() => void save()} aria-busy={busy} style={saved ? { color: "var(--color-success)" } : undefined}>
            {saved ? <CheckIcon className="h-[17px] w-[17px]" /> : <DownloadIcon className="h-[17px] w-[17px]" />}
            <span role="status">{saved ? t("نزل") : t("نزّل")}</span>
          </button>
        )}
      </div>
      {peek && file && <Look peek={peek} />}
    </div>
  );
});
