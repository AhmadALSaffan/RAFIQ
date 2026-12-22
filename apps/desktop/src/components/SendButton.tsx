import type { Ref } from "react";

/** The one button at the end of every box you write in: it sends, and while a reply runs and
 *  nothing is written it stops it. Its colour says which: quiet, ready, or working. */
export function SendButton({
  state,
  label,
  title,
  disabled = false,
  onClick,
  ref,
  className = "",
}: {
  state: "idle" | "ready" | "busy";
  label: string;
  title?: string;
  disabled?: boolean;
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
}) {
  return (
    <button ref={ref} type={onClick ? "button" : "submit"} className={`send ${className}`} data-state={state} onClick={onClick} disabled={disabled} aria-label={label} title={title ?? label}>
      <svg className="up" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 19V5M6 11l6-6 6 6" />
      </svg>
      <svg className="stop" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <rect x="6" y="6" width="12" height="12" rx="2.5" />
      </svg>
    </button>
  );
}
