/**
 * A free model on this computer (agent core/local_model.py): Rafiq installs Ollama on Windows
 * (the official installer, signature checked), downloads a model that speaks Arabic and uses
 * tools, and adds it to the list. On a Mac the user installs Ollama from its site and Rafiq
 * does the rest. The download goes on wherever the user is.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { freeModelStatus, installOllama, pullFreeModel, type LocalJob } from "../../lib/api";
import { cell, useCell } from "../../lib/cached";
import { openExternal } from "../../lib/links";
import { Skeleton } from "../../components/easy/skeleton";
import { ErrorText } from "../../components/ui";
import { t } from "../../i18n";

const freeModelCell = cell(freeModelStatus);

const busy = (job: LocalJob | null | undefined) => Boolean(job && job.status !== "done" && job.status !== "error");
const percent = (job: LocalJob) => (job.total > 0 ? Math.min(100, Math.round((job.completed / job.total) * 100)) : null);

// Set when the user asked for install-then-download: the download starts once Ollama is up,
// whichever page they're on by then.
let wanted: string | null = null;
// The finished download already told: `undefined` until the first look, which finds old ones.
let told: string | null | undefined;

function stepLabel(status: string): string {
  switch (status) {
    case "downloading":
      return t("عم ينزّل…");
    case "checking":
      return t("عم يتأكد من توقيع المثبّت…");
    case "installing":
      return t("عم يثبّت Ollama…");
    case "starting":
      return t("عم يشغّل Ollama…");
    case "adding":
      return t("عم يضيف الموديل لرفيق…");
    default:
      return t("عم يحضّر…");
  }
}

export function useFreeModel(onAdded: (id: string) => void) {
  // Looking for a local server takes a moment; what was found last time shows meanwhile.
  const { data: info } = useCell(freeModelCell, { enabled: false });
  const added = useRef(onAdded);
  added.current = onAdded;

  const load = useCallback(async () => {
    try {
      const next = await freeModelCell.refresh();
      if (wanted && next.install?.status === "done" && !busy(next.pull)) {
        const tag = wanted;
        wanted = null;
        await pullFreeModel(tag);
        told = null;
        await freeModelCell.refresh({ anew: true });
      }
      const ready = next.pull?.status === "done" ? (next.pull.model_id ?? null) : null;
      const fresh = told !== undefined && ready !== null && ready !== told;
      told = ready ?? told ?? null;
      if (fresh && ready) added.current(ready);
      if (next.install?.status === "error" || next.pull?.status === "error") wanted = null;
    } catch {
      // an extra: the page works without it
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const job = info ? (busy(info.pull) ? info.pull : busy(info.install) ? info.install : null) : null;
  const working = job !== null || wanted !== null;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), 1000);
    return () => clearInterval(timer);
  }, [working, load]);
  return { info, job, working, load };
}

/** How far the download is: a line, a word and a number. */
export function FreeModelProgress({ job }: { job: LocalJob | null }) {
  const done = job ? percent(job) : null;
  return (
    <div role="status">
      <div className="mb-1.5 flex justify-between gap-3 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
        <span>{stepLabel(job?.status ?? "")}</span>
        {done !== null && <span className="num" dir="ltr">{`${done}%`}</span>}
      </div>
      <div className="h-1 overflow-hidden rounded-[2px]" style={{ background: "var(--color-border)" }}>
        <div className="h-full rounded-[2px] transition-[width] duration-500" style={{ width: `${done ?? 6}%`, background: "var(--color-accent)" }} />
      </div>
    </div>
  );
}

/** The models offered: a press starts it. */
export function FreeModel({ onAdded }: { onAdded: (id: string) => void }) {
  const { info, job, working, load } = useFreeModel(onAdded);
  const [error, setError] = useState<string | null>(null);

  async function go(tag: string) {
    if (!info) return;
    setError(null);
    try {
      if (info.running || info.installed) {
        await pullFreeModel(tag);
        told = null;
      } else if (info.can_install) {
        wanted = tag;
        await installOllama();
      } else {
        return void (await openExternal(info.download_page));
      }
      await load();
    } catch (e) {
      wanted = null;
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!info)
    return (
      <div className="ways" aria-hidden>
        <Skeleton className="h-[92px] !rounded-xl" />
        <Skeleton className="h-[92px] !rounded-xl" />
      </div>
    );
  if (working)
    return (
      <div className="py-2">
        <FreeModelProgress job={job} />
        <p className="mt-2.5 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
          {t("فيك تكمّل شغلك، التنزيل بيكمّل لحاله.")}
        </p>
      </div>
    );
  const failed = info.pull?.status === "error" ? info.pull.error : info.install?.status === "error" ? info.install.error : null;
  return (
    <>
      <div className="ways">
        {info.recommended.map((m) => {
          const have = info.models.some((name) => name.startsWith(m.tag));
          const tight = info.ram_gb < m.min_ram_gb;
          return (
            <button key={m.tag} type="button" className="way" onClick={() => void go(m.tag)}>
              <b dir="ltr">{m.name}</b>
              <small style={tight ? { color: "var(--color-pending)" } : undefined}>{t("{0} GB تنزيل · بده {1} GB ذاكرة", { 0: String(m.size_gb), 1: String(m.min_ram_gb) })}</small>
              {have ? <small style={{ color: "var(--color-success)" }}>{t("نازل عندك")}</small> : m.tag === info.suggested ? <small style={{ color: "var(--color-pending)" }}>{t("الأنسب لجهازك")}</small> : null}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-[13px]" style={{ color: "var(--color-ink-muted)" }}>
        {info.installed || info.running || info.can_install
          ? t("بدون مفتاح ولا بطاقة: رفيق بيثبّت Ollama وبينزّل الموديل، وكله بيشتغل على جهازك.")
          : t("ثبّت Ollama من موقعه وشغّله، وبعدين ارجع لهون واختار الموديل.")}
      </p>
      <ErrorText message={error ?? failed} />
    </>
  );
}
