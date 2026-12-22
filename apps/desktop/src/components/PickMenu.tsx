/** One of a short list, on a button that says which: what a form's drop-down is in Rafiq. */

import { t } from "../i18n";
import { ChevronDownIcon } from "./Icons";
import { ActionMenu } from "./PlusMenu";

export interface PickOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

export function PickMenu<T extends string>({ value, options, onChange, label, disabled, className = "", empty = t("اختار") }: { value: T; options: PickOption<T>[]; onChange: (value: T) => void; label: string; disabled?: boolean; className?: string; /** What it says when what's chosen isn't there. */ empty?: string }) {
  const current = options.find((o) => o.value === value)?.label ?? empty;
  return (
    <ActionMenu
      title={label}
      label={`${label}: ${current}`}
      disabled={disabled}
      className={`tap tap-text tap-field pick ${className}`}
      items={options.map((o) => ({ id: o.value || "none", label: o.label, title: o.hint ?? o.label, on: o.value === value, run: () => onChange(o.value) }))}
      trigger={
        <>
          <span className="min-w-0 truncate">
            <bdi>{current}</bdi>
          </span>
          <ChevronDownIcon className="turn h-3 w-3 shrink-0" />
        </>
      }
    />
  );
}
