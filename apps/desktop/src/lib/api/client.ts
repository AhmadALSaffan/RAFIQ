import { showGuide } from "../guides";
import { locale, t } from "../../i18n";
/**
 * The one place that talks to the local backend.
 *
 * Everything else in `lib/api/` builds on `request()`; nothing outside this folder should
 * call `fetch` against the agent. Two extras live here because they're cross-cutting: the
 * in-flight counter that drives the top progress bar, and the boot wait the splash uses.
 */

import { getApiConfig } from "../config";

// ── In-flight tracking ────────────────────────────────────────────────────────
// The top progress bar reads this: one counter, bumped around every call, so the UI
// can show that something is happening instead of an empty screen.

let inFlight = 0;
// Requests started inside quietly(): background polls nobody is waiting on.
let quietDepth = 0;

const watchers = new Set<(count: number) => void>();

function announce(): void {
  watchers.forEach((fn) => fn(inFlight));
}

export function onRequestCount(fn: (count: number) => void): () => void {
  watchers.add(fn);
  fn(inFlight);
  return () => watchers.delete(fn);
}

/**
 * Runs `work` without lighting the progress bar: for the checks the app makes on its own
 * every few seconds (a task finishing, a scene the model changed). The bar is for what the
 * user is waiting on; a poll that flashes it every 3 seconds just looks like something's
 * wrong. Requests are counted when they start, so only the ones `work` starts right away —
 * every API helper does — are quiet.
 */
export function quietly<T>(work: () => Promise<T>): Promise<T> {
  quietDepth += 1;
  try {
    return work();
  } finally {
    quietDepth -= 1;
  }
}

/** Wraps any promise so it counts towards the progress bar (streams, uploads…). */
export async function tracked<T>(work: Promise<T>): Promise<T> {
  inFlight += 1;
  announce();
  try {
    return await work;
  } finally {
    inFlight -= 1;
    announce();
  }
}

/** Polls the backend until it answers — it takes a moment to boot in the packaged app. */
export async function waitForBackend(signal?: AbortSignal): Promise<void> {
  const { baseUrl } = await getApiConfig();
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    try {
      const res = await fetch(`${baseUrl}/health`, { cache: "no-store", signal });
      if (res.ok) return;
    } catch {
      // Not listening yet — the sidecar is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(120 + attempt * 60, 600)));
  }
}

/** An error's `detail` as text: the agent's own message, or a validation error's list
 *  (FastAPI answers a rejected request with [{ loc, msg }]), never "[object Object]". */
export function errorText(detail: unknown): string | null {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const lines = detail.map((d) => {
      if (typeof d === "string") return d;
      const item = d as { loc?: unknown[]; msg?: unknown };
      const where = Array.isArray(item.loc) ? item.loc.filter((p) => p !== "body").join(".") : "";
      const msg = typeof item.msg === "string" ? item.msg : JSON.stringify(d);
      return where ? `${where}: ${msg}` : msg;
    });
    return lines.join(" · ") || null;
  }
  if (detail && typeof detail === "object") {
    const msg = (detail as { message?: unknown }).message;
    return typeof msg === "string" ? msg : JSON.stringify(detail);
  }
  return null;
}

/** `fetch`, saying in the user's words that the agent didn't answer (the browser's own is
 *  "Failed to fetch"); its words stay in `detail`. */
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "AbortError") throw e;
    throw Object.assign(new Error(t("ما قدرت أوصل لرفيق. استنى لحظة وجرّب كمان مرة.")), { detail: String(e), offline: true });
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Read before the first await: quietly() only covers what starts synchronously inside it.
  const counted = quietDepth === 0;
  const { baseUrl, token } = await getApiConfig();
  if (counted) {
    inFlight += 1;
    announce();
  }
  try {
    const res = await reach(`${baseUrl}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        // The agent answers errors and notices in the UI's language.
        "Accept-Language": locale(),
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      // A failure the user can fix (Copilot off, a blocked country, no credit…) opens the
      // guide that says how (lib/guides.ts).
      if (detail?.kind) showGuide({ kind: detail.kind, provider: detail.provider });
      throw Object.assign(new Error(errorText(detail?.detail) ?? `${res.status} ${res.statusText}`), { kind: detail?.kind ?? null, status: res.status });
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } finally {
    if (counted) {
      inFlight -= 1;
      announce();
    }
  }
}
