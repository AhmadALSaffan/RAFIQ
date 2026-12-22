/** Design sessions: the brief, the preview, and the handoff to a build session. */

import { request } from "./client";
import type { Design, DesignDiff, DesignDocument, DesignIdentity, DesignSummary, DesignVersion, HandoffResult, IdentityData, IdentityOptions, IdentityProposal, InitQuestion } from "../types";

export async function identityOptions(): Promise<IdentityOptions> {
  return request<IdentityOptions>("/design-identities/options");
}

export async function listIdentities(workspaceId?: string | null): Promise<DesignIdentity[]> {
  const query = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
  return request<DesignIdentity[]>(`/design-identities${query}`);
}

export async function saveIdentity(data: IdentityData, id?: string | null, workspaceId?: string | null): Promise<DesignIdentity> {
  return request<DesignIdentity>(id ? `/design-identities/${id}` : "/design-identities", {
    method: id ? "PUT" : "POST",
    body: JSON.stringify({ name: data.name, data, workspace_id: workspaceId ?? null }),
  });
}

/** The model reads the references (links, uploaded screenshots and pages) and proposes an
 *  identity; nothing is saved until the user saves it in the builder. */
export async function identityFromReferences(modelId: string, urls: string[], attachmentIds: string[], notes: string): Promise<IdentityProposal> {
  return request<IdentityProposal>("/design-identities/from-references", {
    method: "POST",
    body: JSON.stringify({ model_id: modelId, urls, attachment_ids: attachmentIds, notes }),
  });
}

export async function deleteIdentity(id: string): Promise<void> {
  await request<void>(`/design-identities/${id}`, { method: "DELETE" });
}

/** The brief's questions: a site's, or an app board's. */
export async function initQuestions(board = false): Promise<InitQuestion[]> {
  return request<InitQuestion[]>(`/designs/questions${board ? "?type=board" : ""}`);
}

export async function listDesigns(workspaceId?: string | null): Promise<DesignSummary[]> {
  const query = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
  return request<DesignSummary[]>(`/designs${query}`);
}

export async function getDesign(id: string): Promise<Design> {
  return request<Design>(`/designs/${id}`);
}

/** Only the page a design opens on, for its card in the list. */
export async function getDesignPreview(id: string): Promise<string | null> {
  return (await request<{ html: string | null }>(`/designs/${id}/preview`)).html;
}

/** The board as one HTML file, in the design's folder (or Documents/Rafiq/designs). */
export async function saveDesignBoard(id: string, html: string): Promise<{ path: string }> {
  return request<{ path: string }>(`/designs/${id}/board`, { method: "POST", body: JSON.stringify({ html }) });
}

export async function createDesign(
  modelId: string,
  brief: Record<string, string | string[]>,
  workingDir?: string | null,
  title?: string,
  /** Rafiq's search tool for the design chat (null = decide by the model). */
  webSearch?: boolean | null,
  workspaceId?: string | null,
  /** The identity the user built for it. */
  identity?: IdentityData | null,
): Promise<Design> {
  return request<Design>("/designs", {
    method: "POST",
    body: JSON.stringify({
      model_id: modelId,
      brief,
      title,
      working_dir: workingDir ?? null,
      web_search: webSearch ?? null,
      workspace_id: workspaceId ?? null,
      identity: identity ?? null,
    }),
  });
}

/** Everything the preview can open, in the order the switcher shows it. */
export async function listDesignDocuments(id: string): Promise<DesignDocument[]> {
  return request<DesignDocument[]>(`/designs/${id}/documents`);
}

/** One HTML file from the design's folder (documents from the chat come with the design). */
export async function readDesignDocument(id: string, path: string): Promise<{ name: string; html: string }> {
  return request<{ name: string; html: string }>(`/designs/${id}/documents/read?path=${encodeURIComponent(path)}`);
}

export async function setDesignFolder(id: string, workingDir: string | null): Promise<Design> {
  return request<Design>(`/designs/${id}`, { method: "PATCH", body: JSON.stringify({ working_dir: workingDir ?? "" }) });
}

export async function renameDesign(id: string, title: string): Promise<Design> {
  return request<Design>(`/designs/${id}`, { method: "PATCH", body: JSON.stringify({ title }) });
}

export async function deleteDesign(id: string): Promise<void> {
  await request<void>(`/designs/${id}`, { method: "DELETE" });
}

/** Sends the finished design to the session (or task) that will build it. */
export async function handoffDesign(
  id: string,
  body: { target: "chat" | "task"; chat_id?: string; model_id?: string; working_dir?: string },
): Promise<HandoffResult> {
  return request<HandoffResult>(`/designs/${id}/handoff`, { method: "POST", body: JSON.stringify(body) });
}

/** Every version of every document of a design, newest first. */
export async function listDesignVersions(id: string): Promise<DesignVersion[]> {
  return request<DesignVersion[]>(`/designs/${id}/versions`);
}

export async function getDesignVersion(id: string, versionId: string): Promise<DesignVersion & { html: string }> {
  return request(`/designs/${id}/versions/${encodeURIComponent(versionId)}`);
}

/** What changed from version `a` to version `b`. */
export async function compareDesignVersions(id: string, a: string, b: string): Promise<DesignDiff> {
  return request<DesignDiff>(`/designs/${id}/compare?${new URLSearchParams({ a, b })}`);
}

/** Makes an older version the current one for its document. */
export async function restoreDesignVersion(id: string, versionId: string): Promise<Design> {
  return request<Design>(`/designs/${id}/versions/${encodeURIComponent(versionId)}/restore`, { method: "POST" });
}

/** Takes the design back to before one reply of its chat. */
export async function undoDesignReply(id: string, messageId: string): Promise<{ design: Design; restored: string[]; skipped: string[] }> {
  return request(`/designs/${id}/messages/${encodeURIComponent(messageId)}/undo`, { method: "POST" });
}

/** Asks for three variants of the page; the message is what goes to the chat. */
export async function askDesignVariants(id: string): Promise<{ design: Design; message: string }> {
  return request(`/designs/${id}/variants`, { method: "POST" });
}

/** Keeps one variant: it becomes the page, and its direction the design's. */
export async function chooseDesignVariant(id: string, key: string): Promise<Design> {
  return request<Design>(`/designs/${id}/variants/${encodeURIComponent(key)}/choose`, { method: "POST" });
}
