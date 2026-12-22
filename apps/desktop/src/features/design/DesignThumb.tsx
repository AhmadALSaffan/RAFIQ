/** A design's page, small: the real document scaled to its card's width, and inert. */

import { useEffect, useRef, useState } from "react";
import { getDesignPreview, quietly } from "../../lib/api";
import type { DesignSummary } from "../../lib/types";
import { useInView } from "../../lib/inView";
import { Wireframe } from "../../components/brand";
import { t } from "../../i18n";

/** The pages already fetched for the cards, by design and version; the oldest leave first. */
const previews = new Map<string, string | null>();
const PREVIEWS_KEPT = 48;
/** The windows a site and an app's screen are drawn in before they're made small. */
const SITE = 1200;
const PHONE = 390;

function keepPreview(key: string, html: string | null): void {
  previews.delete(key);
  previews.set(key, html);
  if (previews.size > PREVIEWS_KEPT)
    previews.delete(previews.keys().next().value!);
}

/** It's asked for, and runs (its scripts, its animations), only while its card is on screen. */
export function DesignThumb({
  design,
  className,
}: {
  design: DesignSummary;
  className: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const seen = useInView(box);
  const key = `${design.id} ${design.updated_at}`;
  const [html, setHtml] = useState(() => previews.get(key) ?? null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!seen || !design.has_preview) return;
    if (previews.has(key)) return setHtml(previews.get(key) ?? null);
    let alive = true;
    quietly(() => getDesignPreview(design.id))
      .then((page) => {
        keepPreview(key, page);
        if (alive) setHtml(page);
      })
      .catch(() => undefined); // the card keeps its title; the page itself says what's wrong
    return () => {
      alive = false;
    };
  }, [seen, key, design.id, design.has_preview]);

  useEffect(() => {
    const el = face.current;
    if (!el) return;
    const measure = () =>
      setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [design.has_preview]);

  if (!design.has_preview) {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden text-xs ${className}`}
        style={{
          background: "var(--color-surface-2)",
          color: "var(--color-ink-muted)",
        }}
      >
        <Wireframe
          size={150}
          className="absolute -bottom-10 -end-8 opacity-30"
        />
        <span className="relative">{t("لسا ما في معاينة")}</span>
      </div>
    );
  }
  const width = design.board ? PHONE : SITE;
  const scale = size.width / width;
  return (
    <div
      ref={box}
      className={`relative overflow-hidden border ${className}`}
      style={{
        background: html && !design.board ? "white" : "var(--color-surface-2)",
        borderColor: "var(--color-border)",
      }}
    >
      <div
        ref={face}
        className={design.board ? "phone-face" : "absolute inset-0"}
      >
        {seen && html && size.width > 0 && (
          <iframe
            srcDoc={html}
            title={t("معاينة")}
            tabIndex={-1}
            sandbox="allow-scripts"
            className="pointer-events-none absolute border-0"
            style={{
              left: 0,
              top: 0,
              width,
              height: Math.ceil(size.height / scale),
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
            }}
          />
        )}
      </div>
    </div>
  );
}
