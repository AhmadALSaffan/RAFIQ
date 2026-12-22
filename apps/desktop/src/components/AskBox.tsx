/**
 * The box you write in, everywhere but the chat itself (its composer has more to do): the
 * words on top, what goes with them under it, and one button that sends or stops.
 */

import type { ReactNode, Ref } from "react";
import { messageDir } from "../lib/bidi";
import { AutoTextarea } from "./AutoTextarea";
import { SendButton } from "./SendButton";

export function AskBox({
  value,
  onChange,
  label,
  placeholder,
  onSend,
  sendLabel = "",
  sendTitle,
  canSend = true,
  running = false,
  onStop,
  stopLabel,
  tools,
  above,
  below,
  rows = 2,
  maxRows = 10,
  disabled,
  autoFocus,
  required,
  onPaste,
  ref,
  sendRef,
  className = "",
  first,
}: {
  value: string;
  onChange: (value: string) => void;
  /** What it's for, to a screen reader. */
  label: string;
  placeholder?: string;
  /** Enter and the button. Without it the box is a part of a form: Enter starts a new line. */
  onSend?: () => void;
  sendLabel?: string;
  sendTitle?: string;
  canSend?: boolean;
  running?: boolean;
  onStop?: () => void;
  stopLabel?: string;
  /** Beside the button: what to add, which model… */
  tools?: ReactNode;
  above?: ReactNode;
  /** Between the words and the tools. */
  below?: ReactNode;
  rows?: number;
  maxRows?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  required?: boolean;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  ref?: Ref<HTMLTextAreaElement>;
  sendRef?: Ref<HTMLButtonElement>;
  className?: string;
  /** Under a row of tabs whose first one is chosen: that corner is square. */
  first?: boolean;
}) {
  const ready = canSend && Boolean(value.trim()) && !disabled;
  const stoppable = running && onStop;
  return (
    <div className={`msg-box @container ${className}`} data-first={first}>
      {above}
      <AutoTextarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (!onSend || e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (ready && !running) onSend();
        }}
        onPaste={onPaste}
        rows={rows}
        maxRows={maxRows}
        placeholder={placeholder}
        aria-label={label}
        disabled={disabled}
        autoFocus={autoFocus}
        required={required}
        className="msg-text"
        dir={messageDir(value)}
      />
      {below}
      {(tools || onSend) && (
        <div className="msg-tools">
          {tools}
          {onSend && (
            <>
              <span className="flex-1" />
              <SendButton
                ref={sendRef}
                state={stoppable ? "busy" : ready ? "ready" : "idle"}
                label={stoppable ? (stopLabel ?? sendLabel) : sendLabel}
                title={stoppable ? undefined : sendTitle}
                disabled={!stoppable && (!ready || running)}
                onClick={() => (stoppable ? onStop() : onSend())}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
