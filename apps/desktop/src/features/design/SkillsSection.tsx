/**
 * The skills the model reads: bundled ones, the user's own, and a way to install more —
 * from a URL (a GitHub repo, a folder in one, a raw SKILL.md or a zip) or from a short
 * list of well-known design skills. A skill that brings slash commands announces them
 * right after it lands, so the user knows what to type.
 */

import { useEffect, useState } from "react";
import { deleteSkill, installSkillFromUrl, mcpRequirements } from "../../lib/api";
import type { AgentSkill, SkillInstallResult } from "../../lib/types";
import { PageDialog } from "../../components/PageDialog";
import { Segments } from "../../components/Segments";
import { SureButton } from "../../components/SureButton";
import { Button, ErrorText } from "../../components/ui";
import { Card, Hint, Row, Section } from "../settings/controls";
import { CheckIcon, DownloadIcon, ExternalIcon, PencilIcon, PlusIcon, SpinnerIcon } from "../../components/Icons";
import { SkillEditor, type SkillEditorMode } from "./SkillEditor";
import { t } from "../../i18n";
import { notifyFailed } from "../../lib/toast";

type Category = "design" | "writing" | "build";

const CATEGORY_LABEL: Record<Category, string> = {
  design: t("تصميم وصور"),
  writing: t("كتابة وشغل"),
  build: t("بناء أدوات"),
};

const ANTHROPIC = "https://github.com/anthropics/skills/tree/main/skills";

/** Public skills worth having. Each installs straight from its repository (text files only:
 *  a skill is instructions, nothing in it runs). */
const CATALOG: { name: string; url: string; blurb: string; by: string; category: Category }[] = [
  {
    name: "impeccable",
    category: "design",
    url: "https://github.com/pbakaus/impeccable/tree/main/.claude/skills/impeccable",
    blurb: t("النسخة الكاملة من impeccable.style — مسارات audit وpolish وcritique وغيرها لمراجعة التصميم وتحسينه."),
    by: "Paul Bakaus",
  },
  {
    name: "web-design-guidelines",
    category: "design",
    url: "https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines",
    blurb: t("مراجعة الواجهة على قواعد Vercel: وصولية، أداء، نماذج، وحركة."),
    by: "Vercel",
  },
  {
    name: "frontend-design",
    category: "design",
    url: "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
    blurb: t("مهارة Anthropic لواجهات مميّزة بعيدة عن الشكل «الجاهز» — اتجاه بصري واضح وتفاصيل مدروسة."),
    by: "Anthropic",
  },
  {
    name: "ui-ux-pro-max",
    category: "design",
    url: "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    blurb: t("قاعدة كبيرة من أنماط الواجهات، لوحات ألوان، وأزواج خطوط حسب نوع المنتج."),
    by: "nextlevelbuilder",
  },
  {
    name: "canvas-design",
    category: "design",
    url: `${ANTHROPIC}/canvas-design`,
    blurb: t("بوسترات وصور ثابتة بفلسفة تصميم مكتوبة أول، بدل ما يطلع شي عشوائي."),
    by: "Anthropic",
  },
  {
    name: "theme-factory",
    category: "design",
    url: `${ANTHROPIC}/theme-factory`,
    blurb: t("عشر ثيمات جاهزة (ألوان وخطوط) بتنطبق على الشرائح والمستندات والصفحات، أو ثيم جديد على ذوقك."),
    by: "Anthropic",
  },
  {
    name: "brand-guidelines",
    category: "design",
    url: `${ANTHROPIC}/brand-guidelines`,
    blurb: t("مثال كامل لهوية علامة (ألوان وخطوط وقواعد) بتنسخه وبتعدّله لهويتك إنت."),
    by: "Anthropic",
  },
  {
    name: "doc-coauthoring",
    category: "writing",
    url: `${ANTHROPIC}/doc-coauthoring`,
    blurb: t("كتابة مستند طويل معك خطوة خطوة: بيجمع السياق، بيبني الهيكل، وبيراجع كل قسم قبل ما يكمّل."),
    by: "Anthropic",
  },
  {
    name: "internal-comms",
    category: "writing",
    url: `${ANTHROPIC}/internal-comms`,
    blurb: t("رسائل الشغل: تحديثات الفريق، نشرات، أسئلة شائعة، وتقارير الحوادث، بنبرة واضحة ومختصرة."),
    by: "Anthropic",
  },
  {
    name: "mcp-builder",
    category: "build",
    url: `${ANTHROPIC}/mcp-builder`,
    blurb: t("دليل لبناء خادم MCP خاص فيك يوصل رفيق بأي خدمة: التصميم، الأدوات، والاختبار."),
    by: "Anthropic",
  },
];

export function SkillsSection({ skills, onChange }: { skills: AgentSkill[]; onChange: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState<SkillInstallResult | null>(null);
  const [hasNode, setHasNode] = useState<boolean | null>(null);
  const [editing, setEditing] = useState<SkillEditorMode | null>(null);
  const [category, setCategory] = useState<Category | "all">("all");

  useEffect(() => {
    // Only for the hint under the catalog — nothing here runs a command.
    mcpRequirements()
      .then((r) => setHasNode(r.node))
      .catch(() => setHasNode(null));
  }, []);

  const bundled = skills.filter((s) => s.source === "bundled");
  const own = skills.filter((s) => s.source === "user");
  const commands = skills.flatMap((s) => s.commands.map((c) => ({ ...c, skill: s.name })));

  async function install(target: string, key: string) {
    const clean = target.trim();
    if (!clean) return;
    setBusy(key);
    setError(null);
    try {
      const result = await installSkillFromUrl(clean);
      setInstalled(result);
      setUrl("");
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(name: string) {
    await deleteSkill(name).catch((e) => notifyFailed(t("ما قدرت أحذف"), e));
    onChange();
  }

  const list = CATALOG.filter((item) => category === "all" || item.category === category);

  return (
    <div className="page-panel px-6 pb-6">
      <Section
        title={t("مهاراتك")}
        action={
          <button type="button" className="tap tap-m tap-text" onClick={() => setEditing({ kind: "new" })}>
            <PlusIcon className="h-4 w-4" />
            {t("اكتب مهارة")}
          </button>
        }
      >
        {own.map((skill) => (
          <Card key={skill.name}>
            <div className="set-line">
              <div className="set-words">
                <p className="set-name">
                  <bdi>{skill.name}</bdi>
                </p>
                {skill.description && <Hint>{skill.description}</Hint>}
                {skill.commands.length > 0 && <Commands names={skill.commands.map((c) => c.name)} />}
              </div>
              <div className="set-ctl">
                <button type="button" onClick={() => setEditing({ kind: "edit", name: skill.name })} aria-label={t("عدّل المهارة")} title={t("عدّل المهارة")} className="tap tap-m">
                  <PencilIcon className="h-4 w-4" />
                </button>
                <SureButton label={t("احذف المهارة")} onSure={() => void remove(skill.name)} />
              </div>
            </div>
          </Card>
        ))}
        <div>
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void install(url, "url")}
              className="input flex-1"
              placeholder="https://github.com/user/repo"
              aria-label={t("نزّل من رابط")}
              dir="ltr"
            />
            <Button onClick={() => void install(url, "url")} disabled={!url.trim() || busy !== null}>
              {busy === "url" ? <SpinnerIcon className="h-4 w-4" /> : <DownloadIcon className="h-4 w-4" />}
              {t("نزّل من رابط")}
            </Button>
          </div>
          <Hint>{t("مستودع GitHub كامل، مجلد جوّاه، ملف SKILL.md مباشر، أو zip. المستودع اللي فيه أكتر من مهارة بينزّلوا كلهم. بس ملفات نصية بتتنزّل — ما في شي بيتنفّذ.")}</Hint>
          <ErrorText message={error} />
        </div>
      </Section>

      <Section
        title={t("مهارات جاهزة")}
        action={
          <div className="set-ctl">
            <Segments options={(["all", "design", "writing", "build"] as const).map((c) => ({ id: c, label: c === "all" ? t("الكل") : CATEGORY_LABEL[c] }))} value={category} onChange={setCategory} label={t("مهارات جاهزة")} />
          </div>
        }
      >
        {list.map((item) => {
          const have = skills.some((s) => s.name === item.name && s.source === "user");
          return (
            <Row
              key={item.url}
              label={
                <>
                  <bdi>{item.name}</bdi> <span className="text-xs font-normal opacity-60">{item.by}</span>
                </>
              }
              hint={item.blurb}
            >
              <a href={item.url} target="_blank" rel="noreferrer" className="tap tap-m" aria-label={`${item.name}: GitHub`} title="GitHub">
                <ExternalIcon className="h-4 w-4" />
              </a>
              <button type="button" className="tap tap-m tap-text" onClick={() => void install(item.url, item.url)} disabled={busy !== null || have}>
                {busy === item.url ? <SpinnerIcon className="h-4 w-4" /> : have ? <CheckIcon className="h-4 w-4" /> : <DownloadIcon className="h-4 w-4" />}
                {have ? t("منزّلة") : t("نزّلها")}
              </button>
            </Row>
          );
        })}
        {hasNode === false && (
          <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
            {t("ملاحظة: المهارات نصوص بس وما بدها Node.js — بس بعض مهارات التصميم بتشغّل أوامر npx بمشروعك، وهاي بتحتاجه.")}
          </p>
        )}
      </Section>

      <Section title={t("مع رفيق من الأول")}>
        <div>
          <Hint>{t("مدمجة بالتطبيق — ما بدها تنزيل ولا إعداد، وبتشتغل مع أي نموذج (رفيق بيمرّرها كأدوات عادية، مو كميزة خاصة بمزوّد).")}</Hint>
          <div className="mt-2 flex flex-wrap gap-1.5" dir="ltr">
            {bundled.map((skill) => (
              <button key={skill.name} type="button" onClick={() => setEditing({ kind: "view", name: skill.name })} title={skill.description} className="answer">
                {skill.name}
              </button>
            ))}
          </div>
        </div>
        {commands.length > 0 && (
          <div>
            <p className="set-name">{t("أوامر / من المهارات")}</p>
            <Hint>{t("اكتبها بصندوق أي محادثة — كل أمر بيبعت تعليمات المهارة للنموذج.")}</Hint>
            <Commands names={commands.map((c) => c.name)} titles={commands.map((c) => c.description || c.skill)} />
          </div>
        )}
      </Section>

      <SkillEditor open={editing} onClose={() => setEditing(null)} onSaved={onChange} />
      <PageDialog open={installed !== null} onClose={() => setInstalled(null)} width={460} title={installed && installed.skills.length > 1 ? t("انثبّتت {0} مهارات", { 0: installed.skills.length }) : t("انثبّتت المهارة")}>
        {installed && (
          <div className="flex flex-col gap-3">
            <ul className="flex flex-col gap-1.5">
              {installed.skills.map((s) => (
                <li key={s.name} className="text-sm">
                  <b className="font-semibold">
                    <bdi>{s.name}</bdi>
                  </b>
                  {s.description && (
                    <span className="block text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                      {s.description}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {installed.commands.length > 0 ? (
              <div>
                <p className="text-sm">{t("أوامر جديدة صارت بصندوق المحادثة:")}</p>
                <Commands names={installed.commands.map((c) => c.replace(/^\//, ""))} />
              </div>
            ) : (
              <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {t("النموذج بيقرأها لحاله لما تلزم (skill_read)، وبتقدر تذكرها بالاسم بأي محادثة.")}
              </p>
            )}
            <Button onClick={() => setInstalled(null)} className="self-end">
              {t("تمام")}
            </Button>
          </div>
        )}
      </PageDialog>
    </div>
  );
}

/** What's typed after a slash, side by side. */
function Commands({ names, titles }: { names: string[]; titles?: string[] }) {
  return (
    <p className="mt-1.5 flex flex-wrap gap-1.5" dir="ltr">
      {names.map((name, i) => (
        <code key={`${name}-${i}`} title={titles?.[i]} className="rounded-[7px] px-2 py-0.5 text-xs" style={{ background: "var(--color-surface-2)" }}>
          /{name}
        </code>
      ))}
    </p>
  );
}
