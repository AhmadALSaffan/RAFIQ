/** Tabs standing on a box or a list: the chosen one is a part of what's under it, and its
 *  shape slides to the next one chosen. */

import { useLayoutEffect, useRef, type ComponentType } from "react";

export interface BoxTab<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<{ className?: string }>;
  /** How many are waiting there; nothing at zero. */
  count?: number;
}

export function BoxTabs<T extends string>({ tabs, value, onChange, label, controls }: { tabs: BoxTab<T>[]; value: T; onChange: (id: T) => void; label: string; /** The id of what they change. */ controls: string }) {
  const list = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const bar = list.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !tab) return;
    const put = () => {
      mark.current?.style.setProperty("--x", `${tab.offsetLeft}px`);
      mark.current?.style.setProperty("--w", `${tab.offsetWidth}px`);
    };
    put();
    // The first one is simply there; from then on it moves.
    const id = requestAnimationFrame(() => mark.current?.setAttribute("data-moving", "true"));
    if (bar.scrollWidth > bar.clientWidth) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    // The font arriving, or the window changing, moves the tabs.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    observer?.observe(bar);
    observer?.observe(tab);
    return () => {
      cancelAnimationFrame(id);
      observer?.disconnect();
    };
  }, [value]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const at = tabs.findIndex((x) => x.id === value);
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : step ? (at + step + tabs.length) % tabs.length : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to].id);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
  }

  return (
    <div ref={list} className="kinds" role="tablist" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      <span ref={mark} className="kinds-mark" aria-hidden />
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === value} aria-controls={controls} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)}>
          <tab.Icon />
          {tab.label}
          {Boolean(tab.count) && <span className="kinds-count num">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}
