/** Model registry: what the user configured, and what a provider offers. */

import { request } from "./client";
import { providerMeta } from "../providers";
import type {
  DiscoveredModel,
  LlmModel,
  Provider,
} from "../types";

export async function listModels(): Promise<LlmModel[]> {
  return request<LlmModel[]>("/models");
}

export async function createModel(input: {
  name: string;
  provider: Provider;
  modelId: string;
  baseUrl?: string;
  apiKey?: string;
  /** Sign in with this connected account instead of a key. */
  accountId?: string;
  /** Non-secret provider settings (region, api_version, project…). */
  options?: Record<string, string>;
}): Promise<LlmModel> {
  return request<LlmModel>("/models", {
    method: "POST",
    body: JSON.stringify({
      name: input.name,
      provider: input.provider,
      model_id: input.modelId,
      base_url: input.baseUrl,
      api_key: input.apiKey,
      auth_method: input.accountId ? "oauth" : "api_key",
      account_id: input.accountId,
      options: input.options,
    }),
  });
}

/** Points one agent at a different connected account — other agents keep theirs. */
export async function setModelAccount(id: string, accountId: string): Promise<LlmModel> {
  return request<LlmModel>(`/models/${id}/account`, {
    method: "PUT",
    body: JSON.stringify({ account_id: accountId }),
  });
}

/** A new key for an agent; saved only if it works, and never sent back. */
export async function setModelKey(id: string, apiKey: string): Promise<LlmModel> {
  return request<LlmModel>(`/models/${id}/key`, {
    method: "PUT",
    body: JSON.stringify({ api_key: apiKey }),
  });
}

/** Which agent takes over when this one's provider keeps failing (null = none). */
export async function setModelFallback(id: string, fallbackId: string | null): Promise<LlmModel> {
  return request<LlmModel>(`/models/${id}/fallback`, {
    method: "PUT",
    body: JSON.stringify({ fallback_model_id: fallbackId }),
  });
}

export async function deleteModel(id: string): Promise<void> {
  await request<void>(`/models/${id}`, { method: "DELETE" });
}

export async function discoverModels(input: {
  provider: Provider;
  apiKey?: string;
  baseUrl?: string;
  accountId?: string;
  options?: Record<string, string>;
}): Promise<DiscoveredModel[]> {
  return request<DiscoveredModel[]>("/models/discover", {
    method: "POST",
    body: JSON.stringify({
      provider: input.provider,
      api_key: input.apiKey,
      base_url: input.baseUrl,
      account_id: input.accountId,
      options: input.options,
    }),
  });
}

export async function verifyModel(id: string): Promise<LlmModel> {
  return request<LlmModel>(`/models/${id}/verify`, { method: "POST" });
}

export function providerLabel(provider: Provider): string {
  return providerMeta(provider).label;
}

/** The free model on this computer (agent core/local_model.py). */
export interface LocalJob {
  status: string;
  completed: number;
  total: number;
  error: string | null;
  tag?: string;
  model_id?: string | null;
}

export interface LocalModelStatus {
  running: boolean;
  installed: boolean;
  models: string[];
  can_install: boolean;
  download_page: string;
  ram_gb: number;
  suggested: string;
  recommended: { tag: string; name: string; size_gb: number; min_ram_gb: number }[];
  install: LocalJob | null;
  pull: LocalJob | null;
}

export async function freeModelStatus(): Promise<LocalModelStatus> {
  return request<LocalModelStatus>("/models/local");
}

export async function installOllama(): Promise<void> {
  await request("/models/local/install", { method: "POST" });
}

export async function pullFreeModel(tag: string): Promise<void> {
  await request("/models/local/pull", { method: "POST", body: JSON.stringify({ tag }) });
}
