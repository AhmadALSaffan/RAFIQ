/** What the home screen shows of past work (agent api/home.py). */

import type { MadeDocument } from "../types";
import { request } from "./client";

const within = (workspaceId: string | null) => (workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "");

/** The last words of the newest chats, for their cards. */
export async function recentSaid(workspaceId: string | null): Promise<{ id: string; said: string }[]> {
  return request<{ id: string; said: string }[]>(`/home/chats${within(workspaceId)}`);
}

/** The documents the model wrote lately, those still on the disk. */
export async function recentDocuments(workspaceId: string | null): Promise<MadeDocument[]> {
  return request<MadeDocument[]>(`/home/documents${within(workspaceId)}`);
}
