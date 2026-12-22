/** A number typed in dollars; empty or 0 means no limit. */

import { useEffect, useState } from "react";
import { t } from "../../i18n";

export function DollarField({ label, short, value, onCommit }: { label: string; /** The word beside it, when there's more than one in the row. */ short?: string; value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(value ? String(value) : "");
  useEffect(() => setDraft(value ? String(value) : ""), [value]);
  return (
    <label className="set-dollar" title={label}>
      {short && <span>{short}</span>}
      <span dir="ltr" className="input">
        $
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ""))}
          onBlur={() => {
            const next = Number(draft) || 0;
            if (next !== value) onCommit(next);
          }}
          inputMode="decimal"
          placeholder={t("بلا حد")}
          aria-label={label}
          className="num"
        />
      </span>
    </label>
  );
}
