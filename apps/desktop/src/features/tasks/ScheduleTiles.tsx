/** The jobs that start by themselves, a tile each: when it runs next, how the last times
 *  went, and a switch. A press puts it back in the box to change it. */

import { Fragment, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { deleteSchedule, runScheduleNow, saveSchedule } from "../../lib/api";
import { useCell } from "../../lib/cached";
import { schedulesCell } from "../../lib/lists";
import { bigClock, parseUtc, upcomingDay, upcomingLabel } from "../../lib/time";
import { notifyFailed } from "../../lib/toast";
import type { Schedule } from "../../lib/types";
import { BoltIcon, ClockIcon, CopyIcon, DotsIcon, FolderIcon, LayoutIcon, PencilIcon, PlayIcon, TrashIcon } from "../../components/Icons";
import { Ideas } from "../../components/Ideas";
import { ActionMenu } from "../../components/PlusMenu";
import { Skeleton } from "../../components/easy/skeleton";
import { LoadFailed } from "../../components/ui";
import { NoticeInvite, Suggestions } from "../ambient/Suggestions";
import { ideasFor } from "../home/makes";
import { Switch } from "../settings/controls";
import { draftOf, eventIdeas, type TaskDraft } from "./draft";
import { RecentRuns, ScheduleHistory } from "./scheduleHistory";
import { describeSchedule, isEvent } from "./when";
import { t } from "../../i18n";

const EVENT_ICONS = { folder: FolderIcon, clipboard: CopyIcon, app: LayoutIcon } as const;

export function ScheduleTiles({ events, onDraft }: { /** The ones that wait for something, not an hour. */ events: boolean; onDraft: (draft: Partial<TaskDraft>) => void }) {
  const navigate = useNavigate();
  const { data, error, refresh } = useCell(schedulesCell);
  const [noticed, setNoticed] = useState(0);
  // The one whose history is open: one at a time.
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const items = useMemo(() => {
    const at = (s: Schedule) => (!s.enabled ? Infinity : s.next_run_at ? parseUtc(s.next_run_at).getTime() : Number.MAX_VALUE);
    return data?.filter((s) => isEvent(s.kind) === events).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  }, [data, events]);

  const put = (next: Schedule) => schedulesCell.set((list) => (list ?? []).map((s) => (s.id === next.id ? next : s)));

  async function toggle(schedule: Schedule, enabled: boolean) {
    put({ ...schedule, enabled });
    try {
      put(await saveSchedule({ ...schedule, enabled }, schedule.id));
    } catch (e) {
      put(schedule);
      notifyFailed(t("ما قدرت أحفظها"), e);
    }
  }
  async function runNow(schedule: Schedule) {
    try {
      navigate(`/tasks/${await runScheduleNow(schedule.id)}`);
    } catch (e) {
      notifyFailed(t("ما قدرت أشغّلها"), e);
    }
  }
  async function remove(schedule: Schedule) {
    const without = () => schedulesCell.set((list) => (list ?? []).filter((s) => s.id !== schedule.id));
    without();
    try {
      await deleteSchedule(schedule.id);
      without();
    } catch (e) {
      notifyFailed(t("ما قدرت أحذف"), e);
      void refresh();
    }
  }

  const ideas = events ? eventIdeas() : ideasFor("schedule").map((text) => ({ label: text, draft: { text } }));
  return (
    <section>
      <div className="mt-6 flex flex-col gap-2 empty:hidden">
        <Suggestions key={noticed} onAccepted={() => void refresh()} />
        <NoticeInvite onOn={() => setNoticed((n) => n + 1)} />
      </div>
      <h2 className="mb-3 mt-7 text-base font-bold">{items?.length === 0 ? t("أفكار للبداية") : events ? t("عم يراقب") : t("المواعيد الجاية")}</h2>
      {!items && error ? (
        <LoadFailed text={t("ما قدرت أحمّل المجدولة.")} error={error} onRetry={() => void refresh()} />
      ) : !items ? (
        <div className="home-tiles" aria-hidden>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-[16/10] !rounded-[14px]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Ideas ideas={ideas.map((x) => x.label)} Icon={events ? BoltIcon : ClockIcon} onPick={(i) => onDraft(ideas[i].draft)} />
      ) : (
        <ul className="home-tiles plan-tiles">
          {items.map((s, i) => {
            const Icon = isEvent(s.kind) ? EVENT_ICONS[s.kind] : ClockIcon;
            const runs = s.recent ?? [];
            return (
              <Fragment key={s.id}>
                <li className="home-tile" style={{ ["--i" as string]: i }} data-plain={!s.enabled || events}>
                  <button type="button" onClick={() => onDraft(draftOf(s))} title={s.next_run_at && s.enabled ? upcomingLabel(s.next_run_at) : t("عدّل")}>
                    <span className="tile-pic tile-hour grid place-content-center justify-items-center gap-1 text-center" style={{ opacity: s.enabled ? 1 : 0.5 }}>
                      {!events && s.next_run_at && s.enabled ? (
                        <>
                          <span className="num text-[34px] font-bold leading-tight" style={{ fontFamily: "var(--font-display)" }} dir="ltr">
                            {bigClock(s.next_run_at)}
                          </span>
                          <span className="tile-sub num">{upcomingDay(s.next_run_at)}</span>
                        </>
                      ) : (
                        <Icon className="h-9 w-9" style={{ color: s.enabled ? "var(--color-accent)" : "var(--color-ink-muted)" }} />
                      )}
                    </span>
                    <span className="tile-name block truncate" dir="auto">
                      {s.title}
                    </span>
                  </button>
                  <div className="flex items-center gap-1">
                    <span className="tile-sub min-w-0 flex-1 truncate">{describeSchedule(s)}</span>
                    <ActionMenu
                      title={t("أكثر")}
                      label={`${t("أكثر")}: ${s.title}`}
                      className="tap tap-s"
                      width={190}
                      trigger={<DotsIcon className="h-4 w-4" />}
                      items={[
                        { id: "run", label: t("شغّل هلأ"), icon: <PlayIcon />, run: () => void runNow(s) },
                        { id: "edit", label: t("عدّل"), icon: <PencilIcon />, run: () => onDraft(draftOf(s)) },
                        ...(runs.length > 0 || s.last_task_id ? [{ id: "history", label: historyOf === s.id ? t("خبّي السجل") : t("السجل"), icon: <ClockIcon />, run: () => setHistoryOf((id) => (id === s.id ? null : s.id)) }] : []),
                        { id: "delete", label: t("احذف"), icon: <TrashIcon />, danger: true, after: true as const, run: () => void remove(s) },
                      ]}
                    />
                    <Switch checked={s.enabled} onChange={(on) => void toggle(s, on)} label={`${t("مفعّلة")}: ${s.title}`} />
                  </div>
                  {runs.length > 0 && <RecentRuns statuses={runs} />}
                </li>
                {historyOf === s.id && (
                  <li className="plan-history">
                    <p className="font-semibold" dir="auto">
                      {s.title}
                    </p>
                    <ScheduleHistory scheduleId={s.id} />
                  </li>
                )}
              </Fragment>
            );
          })}
        </ul>
      )}
      <p className="mt-7 max-w-[70ch] text-[12.5px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
        {t("رفيق لازم يكون شغّال، ولو بالخلفية بجنب الساعة. الموعد اللي بيفوت وهو مسكّر بيشتغل مرة وحدة أول ما يفتح.")}
      </p>
    </section>
  );
}
