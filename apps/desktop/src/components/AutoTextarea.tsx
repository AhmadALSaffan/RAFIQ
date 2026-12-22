/**
 * The app's multi-line text box: a <textarea> that grows a whole line at a time with its
 * text (from `rows` up to `maxRows`), re-fits when its panel is resized, then scrolls with
 * the caret kept in view. Use it for every multi-line input instead of a bare <textarea>.
 */

import { useCallback, useRef, type ComponentPropsWithoutRef, type Ref } from "react";
import { useAutoGrow } from "../lib/autoGrow";

type Props = ComponentPropsWithoutRef<"textarea"> & {
  ref?: Ref<HTMLTextAreaElement>;
  /** The most lines it grows to before it scrolls. */
  maxRows?: number;
};

export function AutoTextarea({ ref, rows = 2, maxRows, className, ...rest }: Props) {
  const inner = useRef<HTMLTextAreaElement | null>(null);
  const setRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      inner.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as { current: HTMLTextAreaElement | null }).current = el;
    },
    [ref],
  );
  useAutoGrow(inner, rest.value ?? rest.defaultValue, { minRows: rows, maxRows: Math.max(rows, maxRows ?? Math.max(12, rows * 2)) });
  return <textarea ref={setRef} rows={rows} className={`auto-textarea ${className ?? ""}`} {...rest} />;
}
