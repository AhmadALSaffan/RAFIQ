/**
 * What one MCP server's tools may do without asking: one mode for the tools that only read
 * (the server marks them read-only), one for the rest, and one per tool on top. Anything
 * left unset follows the global "MCP tools" permission.
 */

import { useState } from "react";
import { setMcpPermissions } from "../../lib/api";
import type { McpPermissions, McpServer, PermissionMode } from "../../lib/types";
import { PickMenu } from "../../components/PickMenu";
import { Row } from "./controls";
import { t } from "../../i18n";

const MODES: PermissionMode[] = ["auto", "ask", "deny"];

const MODE_LABEL: Record<PermissionMode, string> = {
  auto: t("سماح تلقائي"),
  ask: t("اسأل دايماً"),
  deny: t("ممنوع"),
};

export type ModeSource = "tool" | "group" | "global";

/** The mode a tool ends up with, and which setting gave it — the same rule as the agent
 *  (mcp_bridge.resolve_mode): the tool's own, then read/write, then the global one. */
export function effectiveMode(
  perms: McpPermissions,
  tool: string,
  readOnly: boolean,
  globalMode: PermissionMode,
): { mode: PermissionMode; from: ModeSource } {
  const own = perms.tools[tool];
  if (own) return { mode: own, from: "tool" };
  const group = readOnly ? perms.read : perms.write;
  if (group) return { mode: group, from: "group" };
  return { mode: globalMode, from: "global" };
}

/** A copy with one tool's mode set — or removed, so it follows its group again. */
export function withToolMode(perms: McpPermissions, tool: string, mode: PermissionMode | null): McpPermissions {
  const tools = { ...perms.tools };
  if (mode) tools[tool] = mode;
  else delete tools[tool];
  return { ...perms, tools };
}

function ModeSelect({
  value,
  inherited,
  inheritLabel,
  onChange,
  label,
}: {
  value: PermissionMode | null;
  inherited: PermissionMode;
  inheritLabel: string;
  onChange: (mode: PermissionMode | null) => void;
  label: string;
}) {
  return (
    <PickMenu
      label={label}
      value={value ?? ""}
      options={[{ value: "", label: t("{0} · {1}", { 0: inheritLabel, 1: MODE_LABEL[inherited] }) }, ...MODES.map((m) => ({ value: m, label: MODE_LABEL[m] }))]}
      onChange={(mode) => onChange((mode || null) as PermissionMode | null)}
    />
  );
}

export function McpToolPermissions({
  server,
  globalMode,
  onSaved,
}: {
  server: McpServer;
  globalMode: PermissionMode;
  onSaved: (server: McpServer) => void;
}) {
  const [perms, setPerms] = useState<McpPermissions>(server.permissions);
  const [error, setError] = useState<string | null>(null);
  const tools = server.status.tool_details ?? [];

  async function save(next: McpPermissions) {
    const previous = perms;
    setPerms(next);
    setError(null);
    try {
      onSaved(await setMcpPermissions(server.id, next));
    } catch (err) {
      setPerms(previous);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <Row label={t("الأدوات اللي بتقرأ بس")} hint={t("بحث، عرض، قراءة — الخادم معلّمها إنها ما بتغيّر شي")}>
        <ModeSelect value={perms.read ?? null} inherited={globalMode} inheritLabel={t("الإعداد العام")} label={t("الأدوات اللي بتقرأ بس")} onChange={(mode) => void save({ ...perms, read: mode })} />
      </Row>
      <Row label={t("الأدوات اللي بتعدّل")} hint={t("كل أداة ما معلّمة للقراءة بس — إنشاء، تعديل، حذف، إرسال")}>
        <ModeSelect value={perms.write ?? null} inherited={globalMode} inheritLabel={t("الإعداد العام")} label={t("الأدوات اللي بتعدّل")} onChange={(mode) => void save({ ...perms, write: mode })} />
      </Row>
      <Row
        label={t("كل أداة لحالها")}
        hint={tools.length > 0 ? t("بتنطبق من الرسالة الجاية — ما بدها إعادة اتصال.") : t("لما يتصل الخادم، بتطلع أدواته هون وبتقدر تحدد كل وحدة لحالها.")}
        below={
          <>
            {tools.length > 0 && (
              <ul className="set-list set-tools">
                {tools.map((tool) => (
                  <li key={tool.name}>
                    <span className="min-w-0 flex-1 truncate" title={tool.description || tool.name}>
                      <bdi className="font-mono text-xs">{tool.name}</bdi>
                      {tool.description && (
                        <span className="ms-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                          <bdi>{tool.description}</bdi>
                        </span>
                      )}
                    </span>
                    <ModeSelect
                      value={perms.tools[tool.name] ?? null}
                      inherited={(tool.read_only ? perms.read : perms.write) ?? globalMode}
                      inheritLabel={tool.read_only ? t("مثل أدوات القراءة") : t("مثل أدوات التعديل")}
                      label={tool.name}
                      onChange={(mode) => void save(withToolMode(perms, tool.name, mode))}
                    />
                  </li>
                ))}
              </ul>
            )}
            {error && (
              <p className="set-bad" role="alert">
                {error}
              </p>
            )}
          </>
        }
      />
    </>
  );
}
