/** The small building blocks every settings section uses: a heading, and one line for each
 *  setting with what changes it at its end. */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PickMenu } from "../../components/PickMenu";

/** A setting with more to it than one control: whatever it needs, in the same place. */
export function Card({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <div className="set-row" data-danger={danger || undefined}>
      {children}
    </div>
  );
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="set">
      <div className="set-head">
        <h2>{title}</h2>
        {action}
      </div>
      <div className="set-rows">{children}</div>
    </section>
  );
}

/** What a setting does. One line of it; a press shows the rest when there's more. */
export function Hint({ children }: { children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const look = () => setMore(el.scrollHeight > el.clientHeight + 2);
    look();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(look);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, children, more]);
  if (!more)
    return (
      <p ref={box as React.Ref<HTMLParagraphElement>} className="set-hint">
        {children}
      </p>
    );
  return (
    <button ref={box as React.Ref<HTMLButtonElement>} type="button" className="set-hint" data-open={open} aria-expanded={open} onClick={() => setOpen(!open)}>
      {children}
    </button>
  );
}

/** The name and what it does on one side, the control on the other. */
export function Row({ label, hint, children, below, danger }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; /** Under both, when it opens into more. */ below?: ReactNode; danger?: boolean }) {
  return (
    <Card danger={danger}>
      <div className="set-line">
        <div className="set-words">
          <p className="set-name">{label}</p>
          {hint && <Hint>{hint}</Hint>}
        </div>
        {children && <div className="set-ctl">{children}</div>}
      </div>
      {below}
    </Card>
  );
}

export function Switch({ checked, onChange, label, tone = "inverse" }: { checked: boolean; onChange: (v: boolean) => void; label: string; tone?: "inverse" | "accent" | "danger" }) {
  return <button role="switch" aria-checked={checked} aria-label={label} type="button" onClick={() => onChange(!checked)} className="sw" data-tone={tone} />;
}

export function ToggleRow({ label, hint, checked, onChange, tone }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; tone?: "danger" }) {
  return (
    <Row label={label} hint={hint} danger={tone === "danger" && checked}>
      <Switch checked={checked} onChange={onChange} label={label} tone={tone} />
    </Row>
  );
}

/** One choice out of a short list — saved the moment it changes. */
export function SelectRow({ label, hint, value, options, onChange }: { label: string; hint: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <Row label={label} hint={hint}>
      <PickMenu value={value} options={options} onChange={onChange} label={label} />
    </Row>
  );
}

/**
 * A number on a slider. Dragging only moves the number; letting go saves it, so a sweep
 * across the slider is one save, not fifty.
 */
export function SliderRow({ label, hint, value, min, max, lowLabel, unit = "", step, onCommit, live = false }: { label: string; hint: string; value: number; min: number; max: number; /** What the lowest one means. */ lowLabel?: string; unit?: string; step?: number; onCommit: (n: number) => void; /** Changes while it's dragged: for what isn't saved on the disk. */ live?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <Row label={label} hint={hint}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => {
          const n = Number(e.currentTarget.value);
          setDraft(n);
          if (live) onCommit(n);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label={label}
        aria-valuetext={draft === min && lowLabel ? lowLabel : `${draft}${unit}`}
        title={draft === min ? lowLabel : undefined}
        className="set-range"
      />
      <span className="set-number num">
        {draft}
        {unit}
      </span>
    </Row>
  );
}
