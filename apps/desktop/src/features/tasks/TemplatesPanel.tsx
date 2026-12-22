/**
 * Tasks you start often: your own, the ready-made ones, and the community's.
 */

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { deleteTemplate, exportTemplates, importTemplates, saveTemplate, templateCatalog } from "../../lib/api";
import { saveTextFile } from "../../components/ChatCommands";
import type { CatalogTemplate, LlmModel, TaskTemplate } from "../../lib/types";
import { listContainer, listItem, snappy } from "../../lib/motion";
import { fieldDir } from "../../lib/bidi";
import { Button, ErrorText, Field, LoadFailed, Reveal } from "../../components/ui";
import { useCell } from "../../lib/cached";
import { templatesCell } from "../../lib/lists";
import { notifyFailed } from "../../lib/toast";
import { FolderPicker } from "../../components/FolderPicker";
import { DownloadIcon, GlobeIcon, PlusIcon, SpinnerIcon, TasksIcon, TrashIcon } from "../../components/Icons";
import { variablesOf } from "../../lib/variables";
import { t } from "../../i18n";
import { Skeleton } from "../../components/easy/skeleton";
import { AutoTextarea } from "../../components/AutoTextarea";

export type TemplateSeed = { title: string; prompt: string; model_id?: string | null; working_dir?: string | null };

/** Ready-made jobs anyone can start from. */
export const BUILTIN_TEMPLATES: { name: string; prompt: string }[] = [
  {
    name: t("مراجعة الكود"),
    prompt: t("راجع الكود بهالمجلد: دوّر على الأخطاء، المشاكل الأمنية، والأشياء اللي ممكن تتبسّط. رتّبها حسب الأهمية، وما تعدّل ولا ملف — بس اكتب تقرير."),
  },
  {
    name: t("كتابة اختبارات"),
    prompt: t("اكتب اختبارات للأجزاء المهمة بالمشروع اللي ما عليها اختبارات، شغّلها، وتأكد إنها بتنجح. قلّي شو غطّيت وشو ضل."),
  },
  {
    name: t("تحديث README"),
    prompt: t("اقرأ المشروع وحدّث ملف README ليشرح شو بيعمل، كيف ينثبت ويشتغل، وكيف تنعمل المساهمة. لا تخترع ميزات مو موجودة."),
  },
  {
    name: t("مراجعة فرع"),
    prompt: t("راجع التغييرات على الفرع {{branch}} مقارنة مع {{base}}: الأخطاء، المشاكل الأمنية، والاختبارات الناقصة. لا تعدّل شي — اكتب تقرير مرتب حسب الأهمية."),
  },
  {
    name: t("ترتيب الملفات"),
    prompt: t("رتّب الملفات بهالمجلد بمجلدات منطقية حسب النوع أو الموضوع، وما تحذف شي. اكتبلي ملخص باللي نقلته ولوين."),
  },
];

export function TemplatesPanel({ models, onUse }: { models: LlmModel[]; onUse: (seed: TemplateSeed) => void }) {
  const { data: templates, error: loadError, refresh: load } = useCell(templatesCell);
  const [editing, setEditing] = useState<{ id?: string; name: string; prompt: string; model_id: string; working_dir: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    const without = () => templatesCell.set((list) => (list ?? []).filter((x) => x.id !== id));
    without();
    try {
      await deleteTemplate(id);
      without();
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void load();
    }
  }

  async function save() {
    if (!editing) return;
    setError(null);
    try {
      await saveTemplate(
        { name: editing.name.trim(), prompt: editing.prompt, model_id: editing.model_id || null, working_dir: editing.working_dir || null },
        editing.id,
      );
      setEditing(null);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const all: (TaskTemplate | (typeof BUILTIN_TEMPLATES)[number])[] = [...(templates ?? []), ...BUILTIN_TEMPLATES];

  const [panel, setPanel] = useState<"import" | "community" | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [catalog, setCatalog] = useState<{ source: string; templates: CatalogTemplate[] } | null>(null);
  const [catalogError, setCatalogError] = useState<Error | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const loadCatalog = () => {
    setCatalogError(null);
    templateCatalog().then(setCatalog).catch(setCatalogError);
  };
  useEffect(() => {
    if (panel === "community" && !catalog) loadCatalog();
  }, [panel, catalog]);

  async function doImport(body: { url?: string; templates?: { name: string; prompt: string }[] }, key: string) {
    setBusy(key);
    setError(null);
    try {
      const added = await importTemplates(body);
      setNote(added.length ? t("انضاف {0} قالب", { 0: added.length }) : t("كلها موجودة عندك من قبل."));
      setImportUrl("");
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      setTimeout(() => setNote(null), 2500);
    }
  }

  async function importFile(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as { templates?: unknown } | unknown[];
      const items = (Array.isArray(parsed) ? parsed : (parsed.templates ?? [])) as { name: string; prompt: string }[];
      await doImport({ templates: items.filter((x) => x && typeof x.name === "string" && typeof x.prompt === "string") }, "file");
    } catch {
      setError(t("الملف مش JSON صالح."));
    }
  }

  async function doExport() {
    try {
      const items = await exportTemplates();
      if (!items.length) return setError(t("ما عندك قوالب لتصدّرها."));
      const path = await saveTextFile("rafiq-templates.json", JSON.stringify({ version: 1, templates: items }, null, 2), "json");
      if (path) setNote(t("انحفظت: {0}", { 0: path }));
      setTimeout(() => setNote(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          {t("مهام بتتكرر معك، محفوظة لتبلّشها بضغطة — مع النموذج والمجلد إذا بدك.")}
        </p>
        {!editing && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={() => setPanel(panel === "community" ? null : "community")}>
              <GlobeIcon className="h-3.5 w-3.5" />
              {t("من المجتمع")}
            </Button>
            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={() => setPanel(panel === "import" ? null : "import")}>
              <DownloadIcon className="h-3.5 w-3.5" />
              {t("استورد")}
            </Button>
            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={() => void doExport()}>
              {t("صدّر")}
            </Button>
            <Button onClick={() => setEditing({ name: "", prompt: "", model_id: "", working_dir: "" })}>
              <PlusIcon className="h-4 w-4" />
              {t("قالب جديد")}
            </Button>
          </div>
        )}
      </div>

      {note && (
        <p className="mb-3 text-xs" style={{ color: "var(--color-success)" }}>
          {note}
        </p>
      )}

      <Reveal open={panel === "import"}>
        {panel === "import" && (
          <div className="mb-4 flex flex-col gap-3 rounded-2xl p-4" style={{ background: "var(--color-surface)" }}>
            <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {t("رابط ملف JSON (متل اللي بيطلع من «صدّر»)، أو ملف من جهازك. القوالب اللي أسماؤها موجودة عندك بتنتخطى.")}
            </p>
            <div className="flex gap-2">
              <input value={importUrl} onChange={(e) => setImportUrl(e.target.value)} className="input flex-1 font-mono text-xs" placeholder="https://…/templates.json" dir="ltr" />
              <Button onClick={() => void doImport({ url: importUrl.trim() }, "url")} disabled={!importUrl.trim() || busy !== null}>
                {busy === "url" ? <SpinnerIcon className="h-4 w-4" /> : <DownloadIcon className="h-4 w-4" />}
                {t("استورد من الرابط")}
              </Button>
              <label className="btn-ghost cursor-pointer rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--color-border)" }}>
                {t("من ملف…")}
                <input
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void importFile(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
        )}
      </Reveal>

      <Reveal open={panel === "community"}>
        {panel === "community" && (
          <div className="mb-4 flex flex-col gap-3 rounded-2xl p-4" style={{ background: "var(--color-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {catalog?.source === "remote" ? t("أحدث قائمة من مستودع رفيق.") : t("القائمة اللي جاية مع التطبيق (ما قدرت أجيب الأحدث).")}
              </p>
              {catalog && catalog.templates.length > 0 && (
                <Button variant="ghost" className="px-2 py-1 text-xs" disabled={busy !== null} onClick={() => void doImport({ templates: catalog.templates }, "all")}>
                  {t("أضف الكل")}
                </Button>
              )}
            </div>
            {catalogError ? (
              <LoadFailed text={t("ما قدرت أحمّل القوالب.")} error={catalogError} onRetry={loadCatalog} />
            ) : !catalog ? (
              <Skeleton className="h-16 rounded-lg" />
            ) : catalog.templates.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {t("القائمة فاضية.")}
              </p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {catalog.templates.map((item) => {
                  const have = templates?.some((x) => x.name === item.name);
                  return (
                    <li key={item.name} className="flex flex-col gap-1.5 rounded-[10px] px-3 py-2" style={{ background: "var(--color-surface-2)" }}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium" dir="auto">
                          {item.name}
                        </p>
                        <span className="flex gap-1">
                          {item.tags.slice(0, 2).map((tag) => (
                            <span key={tag} className="rounded-[8px] px-1.5 py-0.5 text-[10px]" style={{ background: "var(--color-surface-2)", color: "var(--color-ink-muted)" }}>
                              {tag}
                            </span>
                          ))}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-xs" style={{ color: "var(--color-ink-muted)" }} dir="auto">
                        {item.prompt}
                      </p>
                      <Button className="mt-auto self-start px-2.5 py-1 text-xs" disabled={have || busy !== null} onClick={() => void doImport({ templates: [item] }, item.name)}>
                        {have ? t("موجود") : busy === item.name ? <SpinnerIcon className="h-3.5 w-3.5" /> : t("أضف")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </Reveal>

      <Reveal open={editing !== null}>
        {editing && (
          <div className="mb-4 flex flex-col gap-4 rounded-2xl p-5" style={{ background: "var(--color-surface)" }}>
            <Field label={t("اسم القالب")}>
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="input" dir={fieldDir(editing.name)} />
            </Field>
            <Field label={t("شو بدك رفيق يعمل؟")}>
              <AutoTextarea value={editing.prompt} onChange={(e) => setEditing({ ...editing, prompt: e.target.value })} rows={4} className="input resize-none" dir={fieldDir(editing.prompt)} />
            </Field>
            <p className="-mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {t("حط {0} مكان اللي بيتغير كل مرة — مثل {{folder}} أو {{branch}}. رفيق بيسألك عنه لما تستخدم القالب، والمجلد والفرع والتاريخ بيتعبّوا لحالهم.", { 0: `{{${t("الاسم")}}}` })}
            </p>
            <FolderPicker value={editing.working_dir} onChange={(v) => setEditing({ ...editing, working_dir: v })} />
            <Field label={t("النموذج (اختياري)")}>
              <select value={editing.model_id} onChange={(e) => setEditing({ ...editing, model_id: e.target.value })} className="input">
                <option value="">{t("اللي بتختاره وقتها")}</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <ErrorText message={error} />
            <div className="flex gap-2">
              <Button onClick={save} disabled={!editing.name.trim() || !editing.prompt.trim()}>
                {t("احفظ القالب")}
              </Button>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                {t("إلغاء")}
              </Button>
            </div>
          </div>
        )}
      </Reveal>

      {!templates && loadError ? (
        <LoadFailed text={t("ما قدرت أحمّل القوالب.")} error={loadError} onRetry={() => void load()} />
      ) : !templates ? (
        <Skeleton className="h-24 rounded-2xl" />
      ) : (
        <motion.ul variants={listContainer} initial="hidden" animate="show" className="grid gap-2 sm:grid-cols-2">
          {all.map((template) => {
            const own = "id" in template;
            return (
              <motion.li
                key={own ? template.id : template.name}
                variants={listItem}
                whileHover={{ y: -2 }}
                transition={snappy}
                className="flex flex-col gap-2 rounded-2xl p-4"
                style={{ background: "var(--color-surface)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
                    <TasksIcon className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                    <span className="truncate" dir="auto">
                      {template.name}
                    </span>
                  </p>
                  {!own && (
                    <span className="shrink-0 rounded-[8px] px-2 py-0.5 text-[10px]" style={{ background: "var(--color-surface-2)", color: "var(--color-ink-muted)" }}>
                      {t("جاهز")}
                    </span>
                  )}
                </div>
                <p className="line-clamp-2 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }} dir="auto">
                  {template.prompt}
                </p>
                {variablesOf(template.prompt, template.name).length > 0 && (
                  <p className="flex flex-wrap gap-1" title={t("بيسألك عنهن قبل ما تبلّش المهمة")}>
                    {variablesOf(template.prompt, template.name).map((name) => (
                      <span
                        key={name}
                        className="rounded-[8px] border px-2 py-0.5 font-mono text-[10.5px]"
                        style={{ borderColor: "var(--color-border)", color: "var(--color-ink)" }}
                        dir="auto"
                      >
                        {`{{${name}}}`}
                      </span>
                    ))}
                  </p>
                )}
                <div className="mt-auto flex items-center gap-1">
                  <Button
                    className="px-2.5 py-1 text-xs"
                    onClick={() =>
                      onUse({
                        title: template.name,
                        prompt: template.prompt,
                        model_id: own ? template.model_id : null,
                        working_dir: own ? template.working_dir : null,
                      })
                    }
                  >
                    {t("استخدمه")}
                  </Button>
                  {own && (
                    <>
                      <Button
                        variant="ghost"
                        className="px-2 py-1 text-xs"
                        onClick={() => setEditing({ id: template.id, name: template.name, prompt: template.prompt, model_id: template.model_id ?? "", working_dir: template.working_dir ?? "" })}
                      >
                        {t("عدّل")}
                      </Button>
                      <button
                        onClick={() => void remove(template.id)}
                        aria-label={t("احذف")}
                        className="rounded-[8px] p-1.5 hover:bg-[var(--color-surface-2)]"
                        style={{ color: "var(--color-ink-muted)" }}
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </motion.li>
            );
          })}
        </motion.ul>
      )}
    </div>
  );
}
