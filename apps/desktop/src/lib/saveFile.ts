import { rawFileUrl, saveFileCopy } from "./api";

/** Inside the app (not the browser build), where there's a file manager and a save dialog. */
export const canReveal = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Saves a copy of a file the model made where the user picks; false when they changed their
 *  mind. The app copies it on the disk; a browser downloads it. */
export async function saveCopy(dir: string, path: string): Promise<boolean> {
  const name = path.split("/").pop() ?? path;
  if (canReveal()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1];
    const to = await save({ defaultPath: name, ...(ext ? { filters: [{ name: ext.toUpperCase(), extensions: [ext] }] } : {}) });
    if (!to) return false;
    await saveFileCopy(dir, path, to);
    return true;
  }
  const response = await fetch(await rawFileUrl(dir, path));
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { detail?: string } | null)?.detail ?? response.statusText);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
