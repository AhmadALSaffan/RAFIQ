/** Everything made of one kind, as pictures: found by name, drawn as they're scrolled to. */

import { useMemo, useState, type ReactNode } from "react";
import { useBatches } from "../lib/batches";
import { fieldDir } from "../lib/bidi";
import { t } from "../i18n";
import { Skeleton } from "./easy/skeleton";
import { SearchIcon } from "./Icons";
import { LoadFailed } from "./ui";

/** Fewer than this are seen at once: nothing to look for. */
const FIND_FROM = 7;

export function Works<T extends { id: string; title: string }>({ title, items, error, failed, retry, empty, scope, onMenu, children }: { title: string; /** Undefined until they're here. */ items: T[] | undefined; error?: Error | null; failed: string; retry: () => void; /** Where there are none yet. */ empty: ReactNode; /** Another list starts from its top. */ scope?: string; /** What the right button opens on one. */ onMenu?: (item: T) => (e: React.MouseEvent) => void; children: (item: T) => ReactNode }) {
  const [words, setWords] = useState("");
  const wanted = words.trim().toLowerCase();
  const found = useMemo(() => (wanted ? items?.filter((x) => x.title.toLowerCase().includes(wanted)) : items) ?? [], [items, wanted]);
  const { limit, end } = useBatches(found.length, { size: 24, key: `${scope} ${wanted}` });

  if (!items) {
    if (error) return <LoadFailed text={failed} error={error} onRetry={retry} />;
    return (
      <div className="works" aria-busy>
        {[0, 1, 2].map((i) => (
          <div key={i}>
            <Skeleton className="aspect-[16/10] !rounded-[14px]" />
            <Skeleton className="mt-3 h-3.5 w-3/4" />
          </div>
        ))}
      </div>
    );
  }
  if (!items.length) return empty;
  return (
    <>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-[17px] font-bold">
          {title} <span className="num ms-1 text-sm font-normal opacity-60">{items.length}</span>
        </h2>
        {(items.length >= FIND_FROM || words) && (
          <label className="find">
            <SearchIcon className="h-4 w-4 shrink-0" />
            <input value={words} onChange={(e) => setWords(e.currentTarget.value)} onKeyDown={(e) => e.key === "Escape" && setWords("")} placeholder={t("دوّر…")} aria-label={`${t("دوّر…")} ${title}`} dir={fieldDir(words)} />
          </label>
        )}
      </div>
      {found.length ? (
        <ul className="works">
          {found.slice(0, limit).map((item, i) => (
            <li key={item.id} className="home-tile" onContextMenu={onMenu?.(item)} style={{ ["--i" as string]: Math.min(i, 8) }}>
              {children(item)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-sm" style={{ color: "var(--color-ink-muted)" }}>
          {t("ما لقيت شي بهالاسم.")}
        </p>
      )}
      <div ref={end} aria-hidden />
    </>
  );
}
