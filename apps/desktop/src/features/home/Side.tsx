/** Beside Home's latest work: the time here and in other cities, and how today is going. */

import { memo, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCell } from "../../lib/cached";
import { inWorkspace, tasksCell, usageCell } from "../../lib/lists";
import { BigNumber, Block, BracketLabel } from "../../components/brand";
import { CLOCK_CITIES, MatrixClock, MAX_CLOCK_CITIES, type ClockCity } from "../../components/easy/matrix-clock";
import { Illustration } from "../../components/Illustration";
import { todayStats } from "./today";
import { t } from "../../i18n";

const CLOCK_KEY = "rafiq-clock-cities";

/** The cities beside the user's own clock, remembered on this computer. */
function savedCities(): ClockCity[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CLOCK_KEY) ?? "null") as unknown;
    if (Array.isArray(raw)) return raw.filter((c): c is ClockCity => typeof c === "string" && c in CLOCK_CITIES).slice(0, MAX_CLOCK_CITIES);
  } catch {
    // a convenience only
  }
  return ["london", "new_york"];
}

function Clock() {
  const [cities, setCities] = useState<ClockCity[]>(savedCities);
  return (
    <Block className="p-5">
      <BracketLabel>{t("الساعة هلق")}</BracketLabel>
      <div className="mt-2">
        <MatrixClock
          cities={cities}
          onChange={(next) => {
            setCities(next);
            try {
              localStorage.setItem(CLOCK_KEY, JSON.stringify(next));
            } catch {
              // a convenience only
            }
          }}
        />
      </div>
    </Block>
  );
}

function Today({ workspaceId }: { workspaceId: string | null }) {
  const navigate = useNavigate();
  const { data: tasks } = useCell(tasksCell);
  const { data: usage } = useCell(usageCell);
  const stats = useMemo(() => todayStats(inWorkspace(tasks, workspaceId) ?? []), [tasks, workspaceId]);
  const spent = workspaceId ? (usage?.by_workspace?.find((w) => w.id === workspaceId)?.today_usd ?? 0) : (usage?.today_usd ?? 0);
  const parts = [
    stats.done > 0 && t("{0} خلصت", { 0: stats.done }),
    stats.running > 0 && t("{0} شغّالة", { 0: stats.running }),
    stats.failed > 0 && t("{0} فشلت", { 0: stats.failed }),
    stats.stopped > 0 && t("{0} توقفت", { 0: stats.stopped }),
  ].filter(Boolean);
  return (
    <button type="button" className="home-today" onClick={() => navigate("/tasks")} title={t("افتح المهام")}>
      <BracketLabel tone="inverse">{t("مهام اليوم")}</BracketLabel>
      <BigNumber value={stats.count} size={56} className="mt-3" />
      <span className="mt-2 block max-w-[55%] text-[13px] leading-relaxed opacity-70">{stats.count ? parts.join(t("، ")) : t("ما بلّشت ولا مهمة اليوم")}</span>
      {spent > 0 && (
        <span className="num mt-1 block text-[13px] opacity-70">
          {t("مصروف اليوم")} <bdi dir="ltr">${spent.toFixed(2)}</bdi>
        </span>
      )}
      <Illustration scene="tasks" size={150} className="home-today-person" />
    </button>
  );
}

export const Side = memo(function Side({ workspaceId }: { workspaceId: string | null }) {
  return (
    <aside className="home-side" aria-label={t("اليوم")}>
      <Clock />
      <Today workspaceId={workspaceId} />
    </aside>
  );
});
