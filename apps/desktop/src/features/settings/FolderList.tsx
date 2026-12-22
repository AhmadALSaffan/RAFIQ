/** The folders a part of Rafiq reads from: add one, take one out, and how far it got. */

import type { ReactNode } from "react";
import { FolderIcon, PlusIcon, RefreshIcon, XIcon } from "../../components/Icons";
import { SureButton } from "../../components/SureButton";
import { pickFolder } from "../../lib/folders";
import { t } from "../../i18n";
import { Row } from "./controls";

export function FolderList({ folders, hint, onChange, status, error, scanning, onScan, onClear, children }: { folders: string[]; hint: string; onChange: (folders: string[]) => void; /** How many it has read, and when. */ status: string; error?: string | null; scanning?: boolean; onScan: () => void; onClear: () => void; children?: ReactNode }) {
  async function add() {
    const picked = await pickFolder();
    if (picked && !folders.includes(picked)) onChange([...folders, picked]);
  }
  return (
    <Row
      label={t("المجلدات")}
      hint={hint}
      below={
        folders.length > 0 && (
          <>
            <ul className="set-list">
              {folders.map((path) => (
                <li key={path}>
                  <FolderIcon className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs" title={path}>
                    <bdi dir="ltr">{path}</bdi>
                  </span>
                  <button type="button" className="tap" onClick={() => onChange(folders.filter((p) => p !== path))} aria-label={t("شيل المجلد")} title={t("شيل المجلد")}>
                    <XIcon className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center gap-1">
              <p className="set-note min-w-0 flex-1" role="status">
                {status}
                {error && (
                  <span className="ms-2" style={{ color: "var(--color-danger)" }}>
                    {error}
                  </span>
                )}
              </p>
              <button type="button" className="tap" onClick={onScan} disabled={scanning} aria-label={t("اقرأ هلأ")} title={t("اقرأ هلأ")}>
                <RefreshIcon className="h-4 w-4" />
              </button>
              <SureButton className="tap" label={t("امسح الفهرس")} ask={t("امسح الفهرس")} onSure={onClear} disabled={scanning} />
            </div>
            {children}
          </>
        )
      }
    >
      <button type="button" className="tap tap-text tap-field" onClick={() => void add()}>
        <PlusIcon className="h-4 w-4" />
        {t("ضيف مجلد")}
      </button>
    </Row>
  );
}
