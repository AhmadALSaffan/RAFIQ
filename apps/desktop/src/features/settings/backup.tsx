/**
 * Settings → General → Backup: everything that is yours in one file, and the way back.
 *
 * Restoring replaces every chat, task and setting, so it never happens on one click: the
 * backup is read first and what it holds is shown — when it was made, how many chats,
 * models, skills — and only then does "replace" do anything. The agent keeps a copy of the
 * data it replaced, and the result says where.
 */

import { useRef, useState } from "react";
import { downloadBackup, inspectBackup, restoreBackupFile, restoreBackupUpload, saveBackup } from "../../lib/api";
import { canPickNatively, revealPath } from "../../lib/folders";
import type { BackupManifest, RestoreResult } from "../../lib/types";
import { Button, Reveal } from "../../components/ui";
import { Row, Section } from "./controls";
import { DownloadIcon, UploadIcon } from "../../components/Icons";
import { locale, t } from "../../i18n";

const zipFilter = () => [{ name: t("نسخة احتياطية"), extensions: ["zip"] }];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p className="set-bad" role="alert">
      {text}
    </p>
  );
}

/** A restore waiting for the user's yes: the manifest (when we could read it first) and how to go ahead. */
type Pending = { manifest: BackupManifest | null; name: string; run: () => Promise<RestoreResult> };

function Counts({ manifest }: { manifest: BackupManifest }) {
  const c = manifest.counts;
  const items: [number, string][] = [
    [c.chats, t("محادثات")],
    [c.messages, t("رسائل")],
    [c.tasks, t("مهام")],
    [c.models, t("نماذج")],
    [c.skills, t("مهارات")],
    [c.attachments, t("مرفقات")],
  ];
  return (
    <p className="mt-1 text-[13px]">
      {items.map(([n, label], i) => (
        <span key={label} className="whitespace-nowrap">
          {i > 0 && " · "}
          <span className="num font-semibold">{n}</span> {label}
        </span>
      ))}
    </p>
  );
}

export function BackupSection() {
  const [busy, setBusy] = useState<"save" | "read" | "restore" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Shown under the card it came from, so a failed save isn't read as a failed restore.
  const [error, setError] = useState<{ where: "save" | "restore"; text: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [restored, setRestored] = useState<RestoreResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function save() {
    setError(null);
    setSaved(null);
    const name = `rafiq-backup-${today()}.zip`;
    try {
      if (await canPickNatively()) {
        const { save: pick } = await import("@tauri-apps/plugin-dialog");
        const path = await pick({ defaultPath: name, filters: zipFilter() });
        if (!path) return;
        setBusy("save");
        setSaved((await saveBackup(path)).path);
      } else {
        setBusy("save");
        const url = URL.createObjectURL(await downloadBackup());
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        URL.revokeObjectURL(url);
        setSaved(name);
      }
    } catch (e) {
      setError({ where: "save", text: message(e) });
    } finally {
      setBusy(null);
    }
  }

  async function pickRestore() {
    setError(null);
    setRestored(null);
    if (!(await canPickNatively())) {
      fileInput.current?.click();
      return;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, directory: false, filters: zipFilter() });
    if (typeof path !== "string") return;
    setBusy("read");
    try {
      // Read before asking: the user decides with what's in the file in front of them.
      const manifest = await inspectBackup(path);
      setPending({ manifest, name: path, run: () => restoreBackupFile(path) });
    } catch (e) {
      setError({ where: "restore", text: message(e) });
    } finally {
      setBusy(null);
    }
  }

  function uploaded(file: File | undefined) {
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    setPending({ manifest: null, name: file.name, run: () => restoreBackupUpload(file) });
  }

  async function confirm() {
    if (!pending) return;
    setBusy("restore");
    setError(null);
    try {
      setRestored(await pending.run());
      setPending(null);
    } catch (e) {
      setError({ where: "restore", text: message(e) });
    } finally {
      setBusy(null);
    }
  }

  const muted = { color: "var(--color-ink-muted)" };

  return (
    <Section title={t("نسخة احتياطية")}>
      <Row
        label={t("احفظ كل شي بملف واحد")}
        hint={t("المحادثات والمهام والإعدادات والنماذج والذاكرة والمهارات اللي نزّلتها والمرفقات. المفاتيح وكلمات السر ما بتنحط فيه أبداً.")}
        below={
          <>
            {error?.where === "save" && <ErrorLine text={error.text} />}
            {saved && (
              <div className="flex items-center gap-2">
                <p className="set-note min-w-0 truncate" title={saved}>
                  {t("انحفظت:")}{" "}
                  <span className="font-mono text-xs" dir="ltr">
                    {saved}
                  </span>
                </p>
                <button type="button" className="tap tap-text" onClick={() => void revealPath(saved)}>
                  {t("افتح المجلد")}
                </button>
              </div>
            )}
          </>
        }
      >
        <button type="button" className="tap tap-text tap-field" onClick={() => void save()} disabled={busy !== null}>
          <DownloadIcon className="h-4 w-4" />
          {busy === "save" ? t("عم يحفظ…") : t("احفظ نسخة")}
        </button>
      </Row>

      <Row
        label={t("استرجع من نسخة")}
        hint={t("بيستبدل كل بياناتك الحالية بالي بالنسخة — وقبلها رفيق بيحفظ نسخة من الحالية، فما في شي بيضيع.")}
        below={
          <>
            <Reveal open={pending !== null}>
              {pending && (
                <div className="set-sheet" data-danger>
                  <p className="set-name">{t("استبدل بياناتك بهالنسخة؟")}</p>
                  <p className="mt-0.5 truncate text-xs" style={muted} title={pending.name} dir="ltr">
                    {pending.name}
                  </p>
                  {pending.manifest && (
                    <>
                      <p className="mt-2 text-xs" style={muted}>
                        {t("انعملت {0} · رفيق {1}", { 0: when(pending.manifest.created_at), 1: pending.manifest.version })}
                      </p>
                      <Counts manifest={pending.manifest} />
                    </>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="danger" onClick={() => void confirm()} disabled={busy !== null}>
                      {busy === "restore" ? t("عم يسترجع…") : t("استبدل بياناتي")}
                    </Button>
                    <Button variant="ghost" onClick={() => setPending(null)} disabled={busy === "restore"}>
                      {t("إلغاء")}
                    </Button>
                  </div>
                </div>
              )}
            </Reveal>
            <Reveal open={restored !== null}>
              {restored && (
                <div className="set-sheet">
                  <p className="set-name" style={{ color: "var(--color-success)" }}>
                    {t("رجعت بياناتك.")}
                  </p>
                  <Counts manifest={restored.manifest} />
                  {restored.missing_secrets > 0 && (
                    <p className="set-note mt-2" style={{ color: "var(--color-ink)" }}>
                      {t("{0} من النماذج والحسابات بدها مفتاحها من جديد — النسخة ما بتحمل مفاتيح. افتحها من صفحة النماذج أو الحسابات.", {
                        0: String(restored.missing_secrets),
                      })}
                    </p>
                  )}
                  <p className="set-note mt-2 truncate" title={restored.safety_copy}>
                    {t("البيانات اللي كانت قبل انحفظت هون:")}{" "}
                    <span className="font-mono text-xs" dir="ltr">
                      {restored.safety_copy}
                    </span>
                  </p>
                  <Button className="mt-3" onClick={() => window.location.reload()}>
                    {t("أعد تحميل التطبيق")}
                  </Button>
                </div>
              )}
            </Reveal>
            {error?.where === "restore" && <ErrorLine text={error.text} />}
          </>
        }
      >
        <button type="button" className="tap tap-text tap-field" onClick={() => void pickRestore()} disabled={busy !== null}>
          <UploadIcon className="h-4 w-4" />
          {busy === "read" ? t("عم يقرأ…") : t("اختار ملف")}
        </button>
        <input ref={fileInput} type="file" accept=".zip" hidden onChange={(e) => uploaded(e.target.files?.[0])} />
      </Row>
    </Section>
  );
}
