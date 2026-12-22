/** One connected account's settings: how a task moves its issues, what the watcher tells
 *  you, which folder each project lives in, the rules that prepare tasks, saved views, and
 *  read-only mode. Every change saves the moment it's made. */

import { useEffect, useState } from "react";
import { saveIntegrationSettings, listIssueProjects } from "../../lib/api";
import type { IntegrationAccount, IntegrationSettings, IssueProject, IssueRule, NoticeKind, SavedView } from "../../lib/types";
import { PickMenu } from "../../components/PickMenu";
import { Segments } from "../../components/Segments";
import { SureButton } from "../../components/SureButton";
import { Row, Switch } from "../settings/controls";
import { ErrorText } from "../../components/ui";
import { FolderIcon, PlusIcon } from "../../components/Icons";
import { pickFolder } from "../../lib/folders";
import { notify } from "../../lib/toast";
import { t } from "../../i18n";

const uid = () => Math.random().toString(36).slice(2, 10);

export const NOTICE_LABEL: Record<NoticeKind, string> = {
  assigned: t("مهمة انسندتلك"),
  mention: t("حدا ذكرك"),
  review: t("طلب مراجعة"),
  comment: t("تعليق جديد"),
  status: t("تغيّرت الحالة"),
  update: t("تحديث"),
};

type Part = "flow" | "watch" | "folders" | "rules" | "views" | "safety";

export function AccountSettings({ account, onSaved }: { account: IntegrationAccount; onSaved: (next: IntegrationAccount) => void }) {
  const [settings, setSettings] = useState<IntegrationSettings>(account.settings);
  const [part, setPart] = useState<Part>("flow");
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<IssueProject[]>([]);
  const can = (c: string) => account.capabilities.includes(c as never);

  useEffect(() => setSettings(account.settings), [account.settings]);
  useEffect(() => {
    if (can("projects")) listIssueProjects(account.id).then(setProjects).catch(() => setProjects([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id]);

  async function save(next: IntegrationSettings) {
    setSettings(next);
    setError(null);
    try {
      onSaved(await saveIntegrationSettings(account.id, next));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ما انحفظ"));
    }
  }
  const life = settings.lifecycle;
  const watch = settings.watch;
  const setLife = (patch: Partial<typeof life>) => void save({ ...settings, lifecycle: { ...life, ...patch } });
  const setWatch = (patch: Partial<typeof watch>) => void save({ ...settings, watch: { ...watch, ...patch } });

  return (
    <div>
      <div className="acct-tabs">
        <Segments<Part>
          label={t("إعدادات الحساب")}
          value={part}
          options={[
            { id: "flow", label: t("طريقة الشغل") },
            { id: "watch", label: t("التنبيهات") },
            { id: "folders", label: t("المجلدات") },
            { id: "rules", label: t("القواعد") },
            ...(can("search") ? [{ id: "views" as const, label: t("العروض") }] : []),
            { id: "safety", label: t("الأمان") },
          ]}
          onChange={setPart}
        />
      </div>

        {part === "flow" && (
        <>
          <p className="set-note py-2">{t("لما تقول «نفّذها» على مهمة، أو الموديل يشتغل على مهمة من هالحساب، هيك بيمشيها رفيق:")}</p>
          <Row label={t("لما يبلّش")}>
            <PickMenu label={t("لما يبلّش")} value={life.on_start} onChange={(v) => setLife({ on_start: v as typeof life.on_start })} options={[
              { value: "in_progress", label: t("انقلها لقيد التنفيذ") },
              { value: "none", label: t("لا تغيّر شي") },
            ]} />
          </Row>
          <Row label={t("اكتب الخطة كتعليق")} hint={t("بمهام «خطة أولاً»: الخطة اللي وافقت عليها بتنكتب على المهمة قبل التنفيذ")}>
            <Switch label={t("اكتب الخطة كتعليق")} checked={life.comment_plan} onChange={(v) => setLife({ comment_plan: v })} />
          </Row>
          <Row label={t("الشغل على git")} hint={t("فرع باسم المهمة فوق آخر commit عندك — مجلدك وتغييراتك ما بتنلمس")}>
            <PickMenu label={t("الشغل على git")} value={life.publish} onChange={(v) => setLife({ publish: v as typeof life.publish })} options={[
              { value: "none", label: t("ولا شي") },
              { value: "commit", label: t("فرع وcommit محلي") },
              { value: "push", label: t("فرع ورفعه") },
              { value: "pull_request", label: t("فرع ورفعه وطلب دمج (PR)") },
            ]} />
          </Row>
          <Row label={t("ملخص الشغل")} hint={t("تعليق على المهمة بشو انعمل، مع رابط الفرع أو الـ PR")}>
            <Switch label={t("ملخص الشغل")} checked={life.comment_summary} onChange={(v) => setLife({ comment_summary: v })} />
          </Row>
          {can("worklog") && (
            <Row label={t("سجّل الوقت")} hint={t("مدة التاسك بتنسجّل على المهمة")}>
              <Switch label={t("سجّل الوقت")} checked={life.log_work} onChange={(v) => setLife({ log_work: v })} />
            </Row>
          )}
          <Row label={t("لما يخلص")}>
            <PickMenu label={t("لما يخلص")} value={life.on_finish} onChange={(v) => setLife({ on_finish: v as typeof life.on_finish })} options={[
              { value: "review", label: t("انقلها للمراجعة") },
              { value: "done", label: t("علّمها مكتملة") },
              { value: "none", label: t("لا تغيّر شي") },
            ]} />
          </Row>
          {life.on_finish === "review" && (
            <Row label={t("اسم حالة المراجعة")} hint={t("الكلمة اللي بيحتويها اسم الحالة عندكم (review، QA، testing…)")}>
              <input className="input w-36 py-1.5 text-sm" dir="ltr" value={life.review_status} onChange={(e) => setSettings({ ...settings, lifecycle: { ...life, review_status: e.target.value } })} onBlur={() => void save(settings)} />
            </Row>
          )}
        </>
        )}

        {part === "watch" && (
        <>
          <Row label={t("راقب هالحساب")} hint={t("رفيق بيطّلع كل شوي على مهامك والإشارات وطلبات المراجعة، وبيعلمك بالجديد")}>
            <Switch label={t("راقب هالحساب")} checked={watch.enabled} onChange={(v) => setWatch({ enabled: v })} />
          </Row>
          {watch.enabled && (
            <>
              <Row label={t("كل قديش")} hint={t("أقل من هيك بيصرف من حد الطلبات عند المنصّة")}>
                <PickMenu label={t("كل قديش")} value={String(watch.every_minutes)} onChange={(v) => setWatch({ every_minutes: Number(v) })} options={[2, 5, 10, 15, 30, 60].map((m) => ({ value: String(m), label: t("كل {0} دقيقة", { 0: m }) }))} />
              </Row>
              <Row
                label={t("علّمني عن")}
                below={
                <div className="answers">
                  {(["assigned", "mention", "review", "comment", "status"] as NoticeKind[]).map((kind) => {
                    const on = watch.kinds.includes(kind);
                    return (
                      <button
                        key={kind}
                        onClick={() => setWatch({ kinds: on ? watch.kinds.filter((k) => k !== kind) : [...watch.kinds, kind] })}
                        aria-pressed={on}
                        type="button"
                        className="answer"
                      >
                        {NOTICE_LABEL[kind]}
                      </button>
                    );
                  })}
                </div>
                }
              />
              <Row label={t("إشعار ويندوز")} hint={t("غير الإشعار جوّا التطبيق")}>
                <Switch label={t("إشعار ويندوز")} checked={watch.desktop} onChange={(v) => setWatch({ desktop: v })} />
              </Row>
            </>
          )}
          {account.watch_error && <ErrorText message={account.watch_error} />}
        </>
        )}

        {part === "folders" && (
        <>
          <p className="set-note py-2">{t("كل مشروع وين موجود على جهازك — «نفّذها» بتفتح التاسك بالمجلد الصح لحالها.")}</p>
          <ProjectMap settings={settings} projects={projects} onChange={(map) => void save({ ...settings, project_map: map })} />
        </>
        )}

        {part === "rules" && (
        <>
          <p className="set-note py-2">{t("لما تنسندلك مهمة جديدة بتطابق قاعدة، رفيق بيحضّرلها تاسك. «خطة أولاً» بتستنى موافقتك قبل ما يعدّل شي.")}</p>
          <Rules rules={settings.rules} onChange={(rules) => void save({ ...settings, rules })} />
        </>
        )}

        {part === "views" && (
          <>
            <p className="set-note py-2">{t("بحث محفوظ بلغة المنصّة (JQL، بحث GitHub، WIQL…) — بيطلع كتبويب بصفحة «شغلي».")}</p>
            <Views views={settings.views} canSprint={can("sprint")} onChange={(views) => void save({ ...settings, views })} />
          </>
        )}

        {part === "safety" && (
        <>
          <Row label={t("قراءة بس")} hint={t("رفيق بيقرأ من هالحساب بس — لا تعليق ولا تعديل ولا نقل حالة، لا منك ولا من الموديل")}>
            <Switch label={t("قراءة بس")} tone="danger" checked={settings.read_only} onChange={(v) => void save({ ...settings, read_only: v })} />
          </Row>
          <p className="set-note py-2">{t("كل تعديل بيعمله رفيق بينسجّل تحت بـ «شو عدّل رفيق»، وفيك تتراجع عنه وين ما المنصّة بتسمح.")}</p>
        </>
        )}
      <ErrorText message={error} />
    </div>
  );
}

function ProjectMap({ settings, projects, onChange }: { settings: IntegrationSettings; projects: IssueProject[]; onChange: (map: Record<string, string>) => void }) {
  const [project, setProject] = useState("");
  const map = settings.project_map;
  const keys = Object.keys(map);

  async function choose(key: string) {
    const folder = await pickFolder(map[key]);
    if (folder) onChange({ ...map, [key]: folder });
    else if (!map[key]) notify({ type: "info", title: t("اكتب المسار يدوياً بالخانة") });
  }

  function add(key: string) {
    onChange({ ...map, [key]: "" });
    void choose(key);
    setProject("");
  }

  return (
    <>
      {keys.length > 0 && (
        <ul className="set-list">
          {keys.map((key) => (
            <li key={key}>
              <bdi className="w-28 shrink-0 truncate font-mono text-xs" title={key}>
                {key}
              </bdi>
              <input className="input min-w-0 flex-1 font-mono text-xs" dir="ltr" value={map[key]} aria-label={t("مجلد {0}", { 0: key })} onChange={(e) => onChange({ ...map, [key]: e.target.value })} />
              <button type="button" onClick={() => void choose(key)} className="tap" aria-label={t("اختار مجلد")} title={t("اختار مجلد")}>
                <FolderIcon className="h-4 w-4" />
              </button>
              <SureButton className="tap" label={t("شيل")} onSure={() => onChange(Object.fromEntries(Object.entries(map).filter(([k]) => k !== key)))} />
            </li>
          ))}
        </ul>
      )}
      {projects.length ? (
        <div className="py-2">
          <PickMenu
            className="tap-field"
            label={t("المشروع")}
            value=""
            empty={t("ضيف مشروع…")}
            options={projects.filter((p) => !(p.key in map)).map((p) => ({ value: p.key, label: p.key === p.name ? p.name : `${p.key} — ${p.name}` }))}
            onChange={add}
          />
        </div>
      ) : (
        <form
          className="set-field"
          onSubmit={(e) => {
            e.preventDefault();
            if (project.trim()) add(project.trim());
          }}
        >
          <input className="input" dir={project ? "ltr" : undefined} placeholder={t("مفتاح المشروع (مثل APP أو owner/repo)")} aria-label={t("المشروع")} value={project} onChange={(e) => setProject(e.target.value)} />
          <button type="submit" className="tap tap-m tap-text tap-field" disabled={!project.trim()}>
            <PlusIcon className="h-4 w-4" />
            {t("أضف")}
          </button>
        </form>
      )}
    </>
  );
}

function Rules({ rules, onChange }: { rules: IssueRule[]; onChange: (rules: IssueRule[]) => void }) {
  const update = (id: string, patch: Partial<IssueRule>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <>
      {rules.length > 0 && (
        <ul className="set-list">
          {rules.map((rule) => (
            <li key={rule.id} className="set-rule">
              <Switch label={t("فعّالة")} checked={rule.enabled} onChange={(v) => update(rule.id, { enabled: v })} />
              <span>{t("إذا فيها الوسم")}</span>
              <input className="input w-28" dir="auto" value={rule.label ?? ""} placeholder="rafiq" aria-label={t("الوسم")} onChange={(e) => update(rule.id, { label: e.target.value || null })} />
              <span>{t("بمشروع")}</span>
              <input className="input w-24" dir={rule.project ? "ltr" : undefined} value={rule.project ?? ""} placeholder={t("أي مشروع")} aria-label={t("المشروع")} onChange={(e) => update(rule.id, { project: e.target.value || null })} />
              <span>{t("وعنوانها فيه")}</span>
              <input className="input w-28" dir="auto" value={rule.contains ?? ""} placeholder={t("أي عنوان")} aria-label={t("العنوان")} onChange={(e) => update(rule.id, { contains: e.target.value || null })} />
              <PickMenu
                label={t("شو يعمل")}
                value={rule.action}
                options={[
                  { value: "plan", label: t("تاسك «خطة أولاً»") },
                  { value: "task", label: t("تاسك يشتغل فوراً") },
                  { value: "notify", label: t("علّمني بس") },
                ]}
                onChange={(v) => update(rule.id, { action: v as IssueRule["action"] })}
              />
              <span className="flex-1" />
              <SureButton className="tap" label={t("احذف القاعدة")} onSure={() => onChange(rules.filter((r) => r.id !== rule.id))} />
              {rule.action !== "notify" && (
                <input className="input w-full" dir="auto" value={rule.note ?? ""} placeholder={t("تعليمات إضافية للتاسك (اختياري)")} aria-label={t("تعليمات إضافية للتاسك (اختياري)")} onChange={(e) => update(rule.id, { note: e.target.value || null })} />
              )}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="tap tap-m tap-text tap-field my-2" onClick={() => onChange([...rules, { id: uid(), enabled: true, label: "rafiq", project: null, contains: null, action: "plan", note: null }])}>
        <PlusIcon className="h-4 w-4" />
        {t("قاعدة جديدة")}
      </button>
    </>
  );
}

function Views({ views, canSprint, onChange }: { views: SavedView[]; canSprint: boolean; onChange: (views: SavedView[]) => void }) {
  const update = (id: string, patch: Partial<SavedView>) => onChange(views.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  return (
    <>
      {views.length > 0 && (
        <ul className="set-list">
          {views.map((view) => (
            <li key={view.id} className="set-rule">
              <input className="input w-36" dir="auto" value={view.name} onChange={(e) => update(view.id, { name: e.target.value })} aria-label={t("الاسم")} />
              {(canSprint || view.kind === "sprint") && (
                <PickMenu
                  label={t("النوع")}
                  value={view.kind}
                  options={[
                    { value: "search", label: t("بحث") },
                    { value: "sprint", label: t("السبرنت") },
                  ]}
                  onChange={(v) => update(view.id, { kind: v as SavedView["kind"] })}
                />
              )}
              <input
                className="input min-w-40 flex-1 font-mono text-xs"
                dir={view.query || view.kind === "search" ? "ltr" : undefined}
                value={view.query}
                aria-label={t("بحث")}
                placeholder={view.kind === "sprint" ? t("مفتاح المشروع (اختياري)") : 'project = APP AND status = "In Review"'}
                onChange={(e) => update(view.id, { query: e.target.value })}
              />
              <SureButton className="tap" label={t("احذف العرض")} onSure={() => onChange(views.filter((v) => v.id !== view.id))} />
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="tap tap-m tap-text tap-field my-2" onClick={() => onChange([...views, { id: uid(), name: t("عرض جديد"), query: "", kind: "search" }])}>
        <PlusIcon className="h-4 w-4" />
        {t("عرض جديد")}
      </button>
    </>
  );
}
