/** The lists more than one page shows, each kept once (see cached.ts). */

import {
  getSettings,
  getUsage,
  listDesigns,
  listIntegrationProviders,
  listIntegrations,
  listMemories,
  listModels,
  listMotionProjects,
  listSchedules,
  listSkills,
  listTasks,
  listTemplates,
  notesTree,
  recentDocuments,
  recentSaid,
  whenSettingsSaved,
} from "./api";
import { cell, useCell, type Cell } from "./cached";
import type { LlmModel, MadeDocument } from "./types";
import { useMemo } from "react";

export const modelsCell = cell(listModels);
export const integrationsCell = cell(listIntegrations);
export const integrationProvidersCell = cell(listIntegrationProviders);
export const skillsCell = cell(listSkills);
export const tasksCell = cell(() => listTasks());
export const designsCell = cell(() => listDesigns());
export const motionCell = cell(() => listMotionProjects());
export const schedulesCell = cell(listSchedules);
export const templatesCell = cell(listTemplates);
export const notesCell = cell(notesTree);
export const memoriesCell = cell(listMemories);
export const usageCell = cell(() => getUsage(1));
export const settingsCell = cell(getSettings);
whenSettingsSaved((saved) => settingsCell.set(saved));

/** One list for each workspace, kept once each. */
function byWorkspace<T>(load: (workspaceId: string | null) => Promise<T>): (workspaceId: string | null) => Cell<T> {
  const cells = new Map<string | null, Cell<T>>();
  return (workspaceId) => {
    let known = cells.get(workspaceId);
    if (!known) cells.set(workspaceId, (known = cell(() => load(workspaceId))));
    return known;
  };
}
export const saidCell = byWorkspace<{ id: string; said: string }[]>(recentSaid);
export const documentsCell = byWorkspace<MadeDocument[]>(recentDocuments);

/** The models that answered their last check, for a list to pick from. */
export function useUsableModels(): LlmModel[] {
  const { data } = useCell(modelsCell);
  return useMemo(() => (data ?? []).filter((m) => m.verify_ok !== false), [data]);
}

/** The ones of a workspace, or all of them when none is chosen. */
export function inWorkspace<T extends { workspace_id?: string | null }>(list: T[] | undefined, workspaceId: string | null): T[] | undefined {
  return workspaceId ? list?.filter((x) => x.workspace_id === workspaceId) : list;
}
