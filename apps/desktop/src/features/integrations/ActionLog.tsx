/** Everything Rafiq changed on the trackers — by you, by a chat, or by a task — with undo
 *  wherever the tracker allows it. */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listIntegrationActions, undoIntegrationAction } from "../../lib/api";
import type { IntegrationAction } from "../../lib/types";
import { LoadFailed } from "../../components/ui";
import { Section } from "../settings/controls";
import { BrandMark } from "../../components/BrandMark";
import { UndoIcon } from "../../components/Icons";
import { timeAgo } from "../../lib/time";
import { notify } from "../../lib/toast";
import { t } from "../../i18n";

export const ACTION_LABEL: Record<string, string> = {
  comment: t("تعليق"),
  comment_edit: t("تعديل تعليق"),
  comment_delete: t("حذف تعليق"),
  status: t("نقل حالة"),
  create: t("مهمة جديدة"),
  update: t("تعديل حقول"),
  link: t("ربط"),
  attach: t("مرفق"),
  worklog: t("تسجيل وقت"),
  pull_request: t("طلب دمج"),
  undo: t("تراجع"),
};

function SourceLink({ source }: { source: IntegrationAction["source"] }) {
  if (source?.task_id) return <Link to={`/tasks/${source.task_id}`} className="underline underline-offset-2">{t("من تاسك")}</Link>;
  if (source?.chat_id) return <Link to={`/chat/${source.chat_id}`} className="underline underline-offset-2">{t("من محادثة")}</Link>;
  return <span>{t("منك")}</span>;
}

export function ActionList({ actions, onUndone }: { actions: IntegrationAction[]; onUndone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!actions.length) {
    return <p className="set-note">{t("رفيق ما عدّل شي لسا.")}</p>;
  }
  return (
    <ul className="set-list acts">
      {actions.map((action) => (
        <li key={action.id} style={{ opacity: action.undone_at ? 0.55 : 1 }}>
          <BrandMark provider={action.provider} className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 text-xs">
              <span className="font-medium">{ACTION_LABEL[action.action] ?? action.action}</span>
              <span className="font-mono" dir="ltr">{action.key}</span>
              <span style={{ color: "var(--color-ink-muted)" }}>· <SourceLink source={action.source} /> · {timeAgo(action.created_at)}</span>
              {action.undone_at && <span style={{ color: "var(--color-ink-muted)" }}>· {t("انلغى")}</span>}
            </p>
            <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs" style={{ color: "var(--color-ink-muted)" }} dir="auto">
              {action.summary}
            </p>
          </div>
          {action.can_undo && (
            <button
              type="button"
              className="tap tap-m tap-text"
              disabled={busy === action.id}
              onClick={async () => {
                setBusy(action.id);
                try {
                  const { message } = await undoIntegrationAction(action.id);
                  notify({ type: "success", title: message });
                  onUndone();
                } catch (err) {
                  notify({ type: "error", title: err instanceof Error ? err.message : t("ما زبط") });
                } finally {
                  setBusy(null);
                }
              }}
            >
              <UndoIcon className="arc-mirror h-3.5 w-3.5" />
              {t("تراجع")}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ActionLog() {
  const [more, setMore] = useState(false);
  const [actions, setActions] = useState<IntegrationAction[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const load = () => {
    setError(null);
    return listIntegrationActions({ limit: 60 }).then(setActions).catch(setError);
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <Section title={t("شو عدّل رفيق")}>
      <div className="!pt-0">
        <p className="set-note">{t("كل تعليق ونقل حالة وتعديل عمله رفيق على المنصّات، ومين طلبه.")}</p>
        {error && <LoadFailed className="mb-3" text={t("ما قدرت أحمّل السجل.")} error={error} onRetry={() => void load()} />}
        {(!error || actions.length > 0) && (
          <div className="mt-2">
            <ActionList actions={more ? actions : actions.slice(0, 5)} onUndone={() => void load()} />
          </div>
        )}
        {!more && actions.length > 5 && (
          <button type="button" className="tap tap-m tap-text mt-1" onClick={() => setMore(true)}>
            {t("الكل ({0})", { 0: actions.length })}
          </button>
        )}
      </div>
    </Section>
  );
}
