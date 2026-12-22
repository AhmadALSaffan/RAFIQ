/** A button with a small menu: the plus beside a message box, and any other that opens a few
 *  things to do or to pick. */

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { t } from "../i18n";
import { CheckIcon, PlusIcon } from "./Icons";
import { useGlide } from "./MenuPanel";
import { Popover } from "./Popover";

export interface PlusItem {
  id: string;
  label: string;
  icon?: ReactNode;
  title?: string;
  /** Picked: ticked, and said so. Leave it out for something that's done, not picked. */
  on?: boolean;
  danger?: boolean;
  /** A line above it, or a heading. */
  after?: true | string;
  /** Stays open after it: for picking more than one. */
  stay?: boolean;
  /** Extra class on its row. */
  className?: string;
  run: () => void;
}

interface MenuProps {
  title: string;
  /** What a screen reader calls it; the title without it. */
  label?: string;
  disabled?: boolean;
  items?: PlusItem[];
  /** Rows of the caller's own, given what closes the menu before it acts. */
  children?: (run: (what: () => void) => () => void) => ReactNode;
}

export function ActionMenu({ title, label = title, disabled = false, items, children, trigger, className = "tap", style, width = 230 }: MenuProps & { /** What's drawn in the button. */ trigger: ReactNode; className?: string; style?: CSSProperties; width?: number }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { list, props: glide } = useGlide<HTMLDivElement>();
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => list.current?.querySelector("button")?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [open, list]);

  const run = (what: () => void) => () => {
    setOpen(false);
    what();
  };
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return button.current?.focus();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...(list.current?.querySelectorAll("button") ?? [])];
    const next = rows.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
    rows[(next + rows.length) % rows.length]?.focus();
  }

  return (
    <>
      <button ref={button} type="button" className={className} style={style} onClick={() => setOpen((v) => !v)} disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={title}>
        {trigger}
      </button>
      <AnimatePresence>
        {open && (
          <Popover anchor={button} width={width} maxHeight={560} onClose={() => setOpen(false)} onKeyDown={onKeyDown}>
            <div ref={list} {...glide} className="glide min-h-0 overflow-y-auto" role="menu" aria-label={label}>
              {items?.map((item) => (
                <Fragment key={item.id}>
                  {item.after && (item.after === true ? <div className="menu-line" /> : <p className="menu-head">{item.after}</p>)}
                  <button
                    type="button"
                    role={item.on === undefined ? "menuitem" : "menuitemcheckbox"}
                    aria-checked={item.on}
                    className={`menu-row outline-none ${item.className ?? ""}`}
                    style={item.danger ? { color: "var(--color-danger)" } : undefined}
                    onClick={item.stay ? item.run : run(item.run)}
                    title={item.title}
                  >
                    {item.icon}
                    <span className="min-w-0 truncate">{item.label}</span>
                    {item.on && <CheckIcon className="ms-auto" style={{ color: "var(--color-accent)" }} />}
                  </button>
                </Fragment>
              ))}
              {children?.(run)}
            </div>
          </Popover>
        )}
      </AnimatePresence>
    </>
  );
}

export function PlusMenu(props: MenuProps) {
  return <ActionMenu {...props} label={t("إضافة")} trigger={<PlusIcon className="turn turn-x h-[18px] w-[18px]" />} />;
}
