/**
 * Which model answers: a small button with its logo and name, and a compact list — a line a
 * model — with how hard it should think under it. The same one in every box you write in.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { providerLabel } from "../lib/api";
import { fieldDir } from "../lib/bidi";
import type { LlmModel } from "../lib/types";
import { t } from "../i18n";
import { BrandMark } from "./BrandMark";
import { effortLabel, effortOptions, type Effort } from "./EffortPicker";
import { BrainIcon, CheckIcon, ChevronDownIcon, ModelsIcon, SearchIcon } from "./Icons";
import { glideTo } from "./MenuPanel";
import { Popover } from "./Popover";
import { PriceTag } from "./PriceTag";
import { Segments } from "./Segments";

/** Past this many models the list gets a search box. */
const SEARCH_FROM = 8;

export function ModelMenu({
  models,
  value,
  onChange,
  openSignal = 0,
  effort,
  onEffort,
  field = false,
  empty,
  disabled = false,
  label,
}: {
  models: LlmModel[];
  value: string;
  onChange: (id: string) => void;
  /** Bumping this opens the list (the /model command). */
  openSignal?: number;
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  /** Filled like a form's field, for where it stands on its own. */
  field?: boolean;
  /** What the button says when there's no model at all; without it nothing is drawn. */
  empty?: string;
  disabled?: boolean;
  /** What this model is for, when there's more than one to pick. */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const current = models.find((m) => m.id === value);
  const searchable = models.length > SEARCH_FROM;
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? models.filter((m) => words.every((w) => `${m.name} ${m.model_id} ${providerLabel(m.provider)}`.toLowerCase().includes(w))) : models;
  }, [models, query]);

  useEffect(() => {
    if (openSignal > 0) setOpen(true);
  }, [openSignal]);

  // Opens on the model in use, with the keyboard on the list.
  useLayoutEffect(() => {
    if (!open) return;
    setQuery("");
    setAt(Math.max(0, models.findIndex((m) => m.id === value)));
    const id = requestAnimationFrame(() => (search.current ?? list.current)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const row = found.length ? (list.current?.children[at] as HTMLElement | undefined) : null;
    row?.scrollIntoView({ block: "nearest" });
    glideTo(list.current, row);
  }, [open, at, found]);

  function shut() {
    setOpen(false);
    button.current?.focus();
  }
  function pick(id: string) {
    onChange(id);
    shut();
  }
  function onKeys(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return shut();
    }
    // The levels under the list keep their own keys.
    if ((e.target as HTMLElement).closest(".seg")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (found.length) setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
    } else if (e.key === "Home" && !query) setAt(0);
    else if (e.key === "End" && !query) setAt(Math.max(0, found.length - 1));
    else if (e.key === "Enter") {
      e.preventDefault();
      if (found[at]) pick(found[at].id);
    }
  }

  if (models.length === 0 && !empty) return <span />;
  const active = found[at] ? `${listId}-${found[at].id}` : undefined;

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || !models.length}
        title={current?.name}
        className={`tap tap-text ${field ? "tap-field" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={current ? (label ? `${label}: ${current.name}` : t("النموذج: {0}", { 0: current.name })) : t("اختار نموذج")}
      >
        {current ? <BrandMark provider={current.provider} className="h-[15px] w-[15px] shrink-0" /> : <ModelsIcon className="h-[15px] w-[15px] shrink-0" />}
        <span className="min-w-0 truncate font-medium" style={{ color: "var(--color-ink)" }}>
          <bdi>{current?.name ?? (models.length ? t("اختار نموذج") : empty)}</bdi>
        </span>
        {effort && <span className="shrink-0 text-xs @max-sm:hidden">{effortLabel(effort)}</span>}
        <ChevronDownIcon className="turn h-3 w-3 shrink-0" />
      </button>
      <AnimatePresence>
      {open && (
        <Popover anchor={button} width={250} maxHeight={380} onClose={() => setOpen(false)} onKeyDown={onKeys}>
          {searchable && (
            <div className="mb-1 flex h-[34px] shrink-0 items-center gap-2 rounded-[9px] px-2.5" style={{ background: "var(--color-surface-2)", color: "var(--color-ink-muted)" }}>
              <SearchIcon className="h-3.5 w-3.5 shrink-0" />
              <input
                ref={search}
                value={query}
                onChange={(e) => {
                  setQuery(e.currentTarget.value);
                  setAt(0);
                }}
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={active}
                placeholder={t("دوّر على نموذج…")}
                aria-label={t("دوّر على نموذج…")}
                className="w-full min-w-0 bg-transparent text-[13px] outline-none"
                style={{ color: "var(--color-ink)" }}
                dir={fieldDir(query)}
              />
            </div>
          )}
          <ul
            ref={list}
            id={listId}
            role="listbox"
            aria-label={t("النماذج")}
            {...(searchable ? {} : { tabIndex: 0, "aria-activedescendant": active })}
            className="glide min-h-[34px] flex-1 overflow-y-auto overscroll-contain outline-none"
          >
            {found.map((m, i) => (
              // The keyboard is handled on the list, which keeps the focus.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={m.id}
                id={`${listId}-${m.id}`}
                role="option"
                aria-selected={m.id === value}
                data-at={i === at}
                onClick={() => pick(m.id)}
                onMouseMove={() => i !== at && setAt(i)}
                className="menu-row"
                title={`${m.name} · ${providerLabel(m.provider)}${m.supports_tools === false ? t(" · بدون أدوات") : ""}`}
              >
                <BrandMark provider={m.provider} className="h-[15px] w-[15px] shrink-0" />
                <span className="min-w-0 flex-1 truncate" style={{ fontWeight: m.id === value ? 600 : 400 }}>
                  <bdi>{m.name}</bdi>
                </span>
                <PriceTag price={m.price} />
                {m.id === value && <CheckIcon style={{ color: "var(--color-accent)" }} />}
              </li>
            ))}
            {found.length === 0 && (
              <li className="px-3 py-5 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {t("ما في نموذج بهالاسم.")}
              </li>
            )}
          </ul>
          {/* How hard the model thinks: this chat's own level, or new chats' default. */}
          {onEffort && (
            <>
              <div className="menu-line shrink-0" />
              <div className="flex shrink-0 items-center gap-2 px-1 pb-0.5 ps-2" title={t("مستوى التفكير")}>
                <BrainIcon className="h-[15px] w-[15px] shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                <Segments options={effortOptions()} value={effort ?? null} onChange={onEffort} label={t("مستوى التفكير")} />
              </div>
            </>
          )}
        </Popover>
      )}
      </AnimatePresence>
    </>
  );
}
