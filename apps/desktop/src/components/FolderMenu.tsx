/** The folder something works in, beside the box it's written in: its name on a small button,
 *  and a menu with the last ones used, another, or none. */

import { folderName, pickFolder, recentFolders, rememberFolder } from "../lib/folders";
import { canReveal } from "../lib/saveFile";
import { t } from "../i18n";
import { FolderIcon, XIcon } from "./Icons";
import { ActionMenu, type PlusItem } from "./PlusMenu";

export function FolderMenu({ value, onChange }: { value: string | null; onChange: (folder: string | null) => void }) {
  const recents = [...(value ? [value] : []), ...recentFolders().filter((p) => p !== value)].slice(0, 6);
  const pick = (folder: string) => {
    rememberFolder(folder);
    onChange(folder);
  };
  const items: PlusItem[] = [
    ...recents.map((p) => ({ id: p, label: folderName(p), title: p, on: p === value, icon: <FolderIcon style={{ color: "var(--color-ink-muted)" }} />, run: () => pick(p) })),
    ...(canReveal() ? [{ id: "browse", label: t("مجلد ثاني…"), after: recents.length > 0 || undefined, icon: <FolderIcon />, run: () => void pickFolder(value ?? undefined).then((picked) => picked && pick(picked)) }] : []),
    ...(value ? [{ id: "none", label: t("بدون مجلد"), icon: <XIcon />, run: () => onChange(null) }] : []),
  ];
  if (!items.length) return null;
  return (
    <ActionMenu
      title={value ?? t("المجلد اللي بيشتغل فيه")}
      label={`${t("مجلد العمل")}: ${value ? folderName(value) : t("بدون مجلد")}`}
      className="tap tap-text"
      items={items}
      trigger={
        <>
          <FolderIcon className="h-4 w-4 shrink-0" />
          <span className="max-w-36 truncate" dir="auto">
            {value ? folderName(value) : t("مجلد")}
          </span>
        </>
      }
    />
  );
}
