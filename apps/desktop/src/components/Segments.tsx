/** A few choices side by side, one of them on. The arrow keys move between them. */
export function Segments<T extends string | null>({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = (e.key === "ArrowLeft") === rtl ? 1 : -1;
    const next = (options.findIndex((o) => o.id === value) + step + options.length) % options.length;
    onChange(options[next].id);
    e.currentTarget.querySelectorAll<HTMLElement>("button")[next]?.focus();
  }
  return (
    <div className="seg" role="radiogroup" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button key={o.id ?? "none"} type="button" role="radio" aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} title={o.hint} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
