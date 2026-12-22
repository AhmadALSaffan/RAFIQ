/** What the watcher found: mentions, review requests, new assignments, comments and status
 *  changes, newest first. Opening one marks it read and shows what it's about. */

import type { IssueNotice } from "../../lib/types";
import { timeAgo } from "../../lib/time";
import { NOTICE_LABEL } from "../integrations/AccountSettings";
import { t } from "../../i18n";

export function Notices({ notices, current, onOpen, onReadAll }: { notices: IssueNotice[]; /** The issue on screen. */ current: string | null; onOpen: (notice: IssueNotice) => void; onReadAll: () => void }) {
  if (!notices.length)
    return <p className="px-3 py-8 text-[13.5px] text-[var(--color-ink-muted)]">{t("ما في تنبيهات. رفيق بيطّلع كل شوي ع حساباتك وبيحطلك هون المنشن وطلبات المراجعة والمهام الجديدة.")}</p>;
  const unread = notices.filter((n) => !n.read_at).length;
  return (
    <>
      {unread > 0 && (
        <button type="button" className="tap tap-text ms-auto flex" onClick={onReadAll}>
          {t("علّم الكل كمقروء ({0})", { 0: unread })}
        </button>
      )}
      <ul>
        {notices.map((notice) => (
          <li key={notice.id} className="job" data-active={current === `${notice.integration_id}::${notice.key}`}>
            <button type="button" className="job-open" onClick={() => onOpen(notice)} title={notice.text ?? undefined}>
              <span className="min-w-0 flex-1" style={{ opacity: notice.read_at ? 0.72 : 1 }}>
                <span className="block truncate font-medium">
                  {NOTICE_LABEL[notice.kind] ?? notice.kind}
                  {": "}
                  <bdi>{notice.title}</bdi>
                </span>
                <span className="job-sub">
                  <bdi className="font-mono">{notice.key}</bdi>
                  {notice.actor && (
                    <>
                      {" · "}
                      <bdi>{notice.actor}</bdi>
                    </>
                  )}
                  {" · "}
                  {timeAgo(notice.happened_at ?? notice.created_at)}
                </span>
              </span>
            </button>
            {!notice.read_at && (
              <span className="job-mark" role="img" aria-label={t("جديد")}>
                <i className="h-2 w-2 rounded-[3px]" style={{ background: "var(--color-accent)" }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
