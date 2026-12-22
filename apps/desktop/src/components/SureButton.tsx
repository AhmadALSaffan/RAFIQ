/** A button for what can't be undone: the first press asks, a second one does it. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import { TrashIcon } from "./Icons";

export function SureButton({ label, ask = t("حذف؟"), onSure, className = "tap tap-m", disabled, children }: { label: string; ask?: string; onSure: () => void; className?: string; disabled?: boolean; /** Words beside the icon before it's pressed. */ children?: ReactNode }) {
  const [sure, setSure] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      disabled={disabled}
      className={`${className} ${sure || children ? "tap-text" : ""} ${sure ? "tap-no" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        clearTimeout(timer.current);
        setSure(!sure);
        if (sure) return onSure();
        timer.current = window.setTimeout(() => setSure(false), 4000);
      }}
      aria-label={sure ? `${label}: ${ask}` : label}
      title={sure ? t("اضغط مرة ثانية للحذف") : label}
    >
      <TrashIcon className="h-4 w-4 shrink-0" />
      {sure ? ask : children}
    </button>
  );
}
