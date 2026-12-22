/**
 * "شغلي" — every issue assigned to the user across every connected tracker, plus the pull
 * requests waiting for their review, what the watcher noticed, each tracker's current
 * sprint, and the user's saved views.
 *
 * The list is on one side, by when things are due, and the one that's chosen is beside it;
 * the first is chosen already. The page owns fetching, filtering, selection and the board.
 * It's a triage screen, so the keyboard is first-class: ↑/↓ or j/k to move, x to tick, Esc
 * to go back, / to search, Ctrl+N for a new issue.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { bulkIssues, createTask, getIssue, listIssues, listNotices, listReviewRequests, markNoticesRead, quietly, runSavedView, sprintIssues } from "../../lib/api";
import type { IntegrationAccount, IssueNotice, TaskMode, TrackerIssue } from "../../lib/types";
import { useCell } from "../../lib/cached";
import { fieldDir } from "../../lib/bidi";
import { recentFolders } from "../../lib/folders";
import { queueChatMessage } from "../../lib/handoff";
import { openExternal } from "../../lib/links";
import { integrationsCell, modelsCell } from "../../lib/lists";
import { timeAgo } from "../../lib/time";
import { notify, notifyFailed } from "../../lib/toast";
import { BoxTabs, type BoxTab } from "../../components/BoxTabs";
import { BrandMark } from "../../components/BrandMark";
import { usePageMenu } from "../../components/ContextMenu";
import { AdjustIcon, BellIcon, BoardIcon, CheckCircleIcon, ClockIcon, DotsIcon, InboxIcon, ListIcon, PlusIcon, PullRequestIcon, RefreshIcon, SearchIcon, XIcon } from "../../components/Icons";
import { PageScene } from "../../components/PageScene";
import { ActionMenu, type PlusItem } from "../../components/PlusMenu";
import { Skeleton } from "../../components/easy/skeleton";
import { LoadFailed } from "../../components/ui";
import { ARRANGE, arrangeIssues, isOverdue, type Arrange } from "./arrange";
import { Board } from "./Board";
import { CreateIssue } from "./CreateIssue";
import { IssuePanel } from "./IssuePanel";
import { Notices } from "./Notices";
import { IssueRow, issueId } from "./pieces";
import { t } from "../../i18n";

type Tab = "mine" | "reviews" | "notices" | `sprint:${string}` | `view:${string}:${string}`;

const PAGE = 60;
const NO_ACCOUNTS: IntegrationAccount[] = [];

/** "Assigned to me" as it last was: the trackers take seconds, so coming back shows this first. */
let lastMine: TrackerIssue[] | null = null;

function kept<T extends string>(key: string, allowed: readonly T[], usual: T): T {
  const value = localStorage.getItem(key) as T | null;
  return value && allowed.includes(value) ? value : usual;
}
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable — the choice lasts for this visit
  }
}

export function WorkPage() {
  const navigate = useNavigate();
  const accountsList = useCell(integrationsCell);
  const accounts = accountsList.data ?? NO_ACCOUNTS;
  const { data: models = [] } = useCell(modelsCell);
  const [issues, setIssues] = useState<TrackerIssue[]>(() => lastMine ?? []);
  const [notices, setNotices] = useState<IssueNotice[]>([]);
  const [tab, setTab] = useState<Tab>("mine");
  const [sprintName, setSprintName] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [loading, setLoading] = useState(lastMine === null);
  // What the list on screen is of, and the request its answer will come from.
  const shown = useRef(lastMine ? "mine false" : "");
  const asked = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [includeDone, setIncludeDone] = useState(false);
  const [arrange, setArrange] = useState<Arrange>(() => kept("rafiq.work.arrange", ARRANGE.map((a) => a.id), "due"));
  const [layout, setLayout] = useState<"list" | "board">(() => kept("rafiq.work.layout", ["list", "board"], "list"));
  // The one beside the list. It stays there when a refresh or a search takes it off the list.
  const [current, setCurrent] = useState<TrackerIssue | null>(null);
  // The user chose it, rather than it being the first: where only one fits, that's what shows.
  const [picked, setPicked] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<{ parent: TrackerIssue | null } | null>(null);
  const [asking, setAsking] = useState<{ action: "add_label" | "comment"; value: string } | null>(null);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const [cheer, setCheer] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [params, setParams] = useSearchParams();

  const pick = useCallback((issue: TrackerIssue) => {
    setCurrent(issue);
    setPicked(true);
  }, []);
  /** One that may not be in the list: from the search box, a task, or a notice. */
  const openByKey = useCallback(
    async (integrationId: string, key: string) => {
      try {
        pick(await getIssue(integrationId, key));
        return true;
      } catch (e) {
        notifyFailed(t("ما قدرت أفتح {0}", { 0: key }), e);
        return false;
      }
    },
    [pick],
  );

  // Arriving from the search box (?open=) or its "new issue" command (?new=1).
  useEffect(() => {
    const open = params.get("open");
    const fresh = params.get("new");
    if (!open && !fresh) return;
    if (open) {
      const [integrationId, ...key] = open.split("::");
      void openByKey(integrationId, key.join("::"));
    }
    if (fresh) setCreating({ parent: null });
    setParams({}, { replace: true });
  }, [params, setParams, openByKey]);

  const load = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setRefreshing(true);
      const mine = ++asked.current;
      // Another tab was opened while this one's answer was on its way: it isn't shown there.
      const current = () => mine === asked.current;
      try {
        if (tab === "notices") {
          const list = await listNotices({ limit: 100 });
          if (current()) setNotices(list);
        } else {
          let list: TrackerIssue[];
          let sprint: string | null = null;
          if (tab === "reviews") list = await listReviewRequests();
          else if (tab.startsWith("sprint:")) {
            const result = await sprintIssues(tab.slice(7));
            sprint = result.name;
            list = result.issues;
          } else if (tab.startsWith("view:")) {
            const [, accountId, viewId] = tab.split(":");
            list = await runSavedView(accountId, viewId);
          } else list = await listIssues("", limit, includeDone);
          if (!current()) return;
          setSprintName(sprint);
          setIssues(list);
          shown.current = `${tab} ${includeDone}`;
          if (tab === "mine" && !includeDone) lastMine = list;
        }
        if (!current()) return;
        setFetchedAt(new Date());
        setError(null);
      } catch (err) {
        if (!current()) return;
        setError(err instanceof Error ? err.message : t("ما قدرت أجيب المهام"));
        if (shown.current !== `${tab} ${includeDone}`) setIssues([]);
      } finally {
        if (current()) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [includeDone, tab, limit],
  );

  function switchLayout(next: "list" | "board") {
    setLayout(next);
    setPicked(false);
    keep("rafiq.work.layout", next);
  }
  function switchTab(next: Tab) {
    if (next === tab) return;
    setTab(next);
    setCurrent(null);
    setPicked(false);
    setAsking(null);
    // Straight away: what the last tab held never shows under this one's name.
    if (next !== "notices" && shown.current !== `${next} ${includeDone}`) {
      setIssues([]);
      setLoading(true);
    }
  }

  usePageMenu(() => [
    { id: "refresh", label: t("حدّث المهام"), onSelect: () => void load(true) },
    { id: "new", label: t("مهمة جديدة (Ctrl+N)"), onSelect: () => setCreating({ parent: null }) },
    { id: "layout", label: layout === "list" ? t("اعرضها كلوح") : t("اعرضها كقائمة"), onSelect: () => switchLayout(layout === "list" ? "board" : "list") },
    {
      id: "clear",
      label: t("امسح البحث والفلاتر"),
      onSelect: () => {
        setSearch("");
        setProviderFilter(null);
        setOverdueOnly(false);
      },
    },
    { id: "accounts", label: t("حسابات الربط"), onSelect: () => navigate("/integrations") },
  ]);

  useEffect(() => {
    // So the tab says how many are new before it's opened.
    quietly(() => listNotices({ limit: 100 }))
      .then(setNotices)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    // "Load more" and coming back keep what's on screen; another tab starts empty.
    if (shown.current !== `${tab} ${includeDone}`) {
      setLoading(true);
      setTicked(new Set());
    }
    void load();
    const id = setInterval(() => void quietly(() => load()), 60_000);
    return () => clearInterval(id);
  }, [load, tab, includeDone]);

  const listTab = tab !== "notices";
  const board = listTab && layout === "board";
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((i) => {
      if (providerFilter && i.provider !== providerFilter) return false;
      if (overdueOnly && !isOverdue(i)) return false;
      if (!q) return true;
      return [i.title, i.key, i.project, i.status, i.assignee, ...(i.labels ?? [])].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
  }, [issues, search, providerFilter, overdueOnly]);
  const groups = useMemo(() => arrangeIssues(filtered, arrange), [filtered, arrange]);
  const ordered = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const providers = useMemo(() => [...new Set(issues.map((i) => i.provider))], [issues]);
  const overdueCount = useMemo(() => issues.filter(isOverdue).length, [issues]);

  // The first is open already.
  useEffect(() => {
    if (!current && !loading && !board && listTab && ordered.length) setCurrent(ordered[0]);
  }, [current, loading, board, listTab, ordered]);
  const currentId = current ? issueId(current) : null;
  useEffect(() => {
    if (currentId) listRef.current?.querySelector(`[data-id="${CSS.escape(currentId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [currentId]);

  const toggle = useCallback(
    (id: string) =>
      setTicked((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  // Triage without the mouse.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setCreating({ parent: null });
        return;
      }
      // An open menu or form has its own keys.
      if (event.defaultPrevented || target?.closest("[role=menu], [role=dialog], [role=tablist]")) return;
      if (event.key === "Escape") {
        if (ticked.size) return setTicked(new Set());
        if (picked) return setPicked(false);
      }
      if (event.ctrlKey || event.metaKey || event.altKey || target?.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (!listTab || !ordered.length) return;
      if (event.key === "x" && currentId) return toggle(currentId);
      const down = event.key === "ArrowDown" || event.key === "j";
      if (!down && event.key !== "ArrowUp" && event.key !== "k") return;
      event.preventDefault();
      const at = ordered.findIndex((i) => issueId(i) === currentId);
      const next = at < 0 ? 0 : at + (down ? 1 : -1);
      pick(ordered[(next + ordered.length) % ordered.length]);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ordered, currentId, picked, ticked, listTab, pick, toggle]);

  // Update in place so the row reflects the new status without a full refetch.
  const changed = useCallback((updated: TrackerIssue) => setIssues((prev) => prev.map((i) => (issueId(i) === issueId(updated) ? { ...i, ...updated } : i))), []);

  async function bulk(action: Parameters<typeof bulkIssues>[1], value?: string) {
    const items = issues.filter((i) => ticked.has(issueId(i))).map((i) => ({ integration_id: i.integration_id, key: i.key }));
    try {
      const results = await bulkIssues(items, action, value);
      const failed = results.filter((r) => !r.ok);
      notify({
        type: failed.length ? "warning" : "success",
        title: t("{0} من {1} زبطت", { 0: results.length - failed.length, 1: results.length }),
        description:
          failed
            .slice(0, 3)
            .map((f) => `${f.key}: ${f.message}`)
            .join("\n") || undefined,
      });
      setTicked(new Set());
      void load();
    } catch (err) {
      notifyFailed(t("ما زبط"), err);
    }
  }

  async function runTask(issue: TrackerIssue, mode: TaskMode) {
    const model = models.find((m) => m.verify_ok !== false);
    if (!model) throw new Error(t("أضف نموذج شغّال أولاً من صفحة النماذج."));
    const account = accounts.find((a) => a.id === issue.integration_id);
    const mapped = account && issue.project_key ? account.settings.project_map[issue.project_key] : undefined;
    const task = await createTask({
      title: `${issue.key}: ${issue.title}`.slice(0, 100),
      prompt: t("اشتغل على هالمهمة من {0}:\n\n{1} — {2}\nالحالة: {3}\nالرابط: {4}\n\n{5}", { 0: issue.integration_name, 1: issue.key, 2: issue.title, 3: issue.status, 4: issue.url, 5: issue.description ?? "" }),
      modelId: model.id,
      // The account's folder for this project wins; the agent picks it when none is sent.
      workingDir: mapped ? undefined : recentFolders()[0],
      mode,
      issue: { integration_id: issue.integration_id, key: issue.key },
    });
    navigate(`/tasks/${task.id}`);
  }

  async function openNotice(notice: IssueNotice) {
    if (!notice.read_at) {
      setNotices((prev) => prev.map((n) => (n.id === notice.id ? { ...n, read_at: new Date().toISOString() } : n)));
      markNoticesRead([notice.id]).catch(() => undefined);
    }
    // Its account may be gone, or it isn't an issue: its page still opens.
    if (!(await openByKey(notice.integration_id, notice.key)) && notice.url) void openExternal(notice.url);
  }

  const connected = useMemo(() => accounts.filter((a) => a.verify_ok !== false), [accounts]);
  const unread = notices.filter((n) => !n.read_at).length;

  // Sprints and saved views: one has a tab of its own; more wait under the dots, and the
  // chosen one gets the tab.
  const extras = useMemo<BoxTab<Tab>[]>(() => {
    const mark = (provider: string) => ({ className }: { className?: string }) => <BrandMark provider={provider} className={className ?? "h-[15px] w-[15px]"} />;
    return [
      ...connected.filter((a) => a.capabilities.includes("sprint")).map((a) => ({ id: `sprint:${a.id}` as Tab, label: t("السبرنت"), Icon: mark(a.provider) })),
      ...connected.flatMap((a) => a.settings.views.filter((v) => v.query || v.kind === "sprint").map((v) => ({ id: `view:${a.id}:${v.id}` as Tab, label: v.name, Icon: mark(a.provider) }))),
    ];
  }, [connected]);
  const extraShown = extras.length === 1 ? extras : extras.filter((x) => x.id === tab);
  const tabs: BoxTab<Tab>[] = [
    { id: "mine", label: t("مهامي"), Icon: InboxIcon },
    ...(connected.some((a) => a.capabilities.includes("reviews")) ? [{ id: "reviews" as Tab, label: t("بانتظار مراجعتي"), Icon: PullRequestIcon }] : []),
    { id: "notices", label: t("تنبيهات"), Icon: BellIcon, count: unread },
    ...extraShown,
  ];

  const filters: PlusItem[] = [
    ...(board ? [] : ARRANGE.filter((a) => a.id !== "provider" || providers.length > 1).map((a, i) => ({ id: a.id, label: a.label, on: arrange === a.id, after: i === 0 ? t("رتّب حسب") : undefined, run: () => (setArrange(a.id), keep("rafiq.work.arrange", a.id)) }))),
    ...(providers.length > 1
      ? [
          { id: "all", label: t("كل المنصّات"), on: !providerFilter, after: true as const, run: () => setProviderFilter(null) },
          ...providers.map((p) => ({ id: `p-${p}`, label: accounts.find((a) => a.provider === p)?.name ?? p, icon: <BrandMark provider={p} className="h-4 w-4" />, on: providerFilter === p, run: () => setProviderFilter(p) })),
        ]
      : []),
    { id: "late", label: t("المتأخرة بس"), icon: <ClockIcon />, on: overdueOnly, after: true, run: () => setOverdueOnly((v) => !v) },
    ...(tab === "mine" ? [{ id: "done", label: t("مع المكتملة"), icon: <CheckCircleIcon />, on: includeDone, run: () => setIncludeDone((v) => !v) }] : []),
    { id: "layout", label: board ? t("اعرضها كقائمة") : t("اعرضها كلوح"), icon: board ? <ListIcon /> : <BoardIcon />, run: () => switchLayout(board ? "list" : "board") },
    { id: "refresh", label: t("حدّثها"), icon: <RefreshIcon />, title: fetchedAt ? t("آخر تحديث {0}", { 0: timeAgo(fetchedAt.toISOString()) }) : undefined, run: () => void load(true) },
  ];
  const narrowed = Boolean(search.trim() || providerFilter || overdueOnly);

  const none = Boolean(accountsList.data) && connected.length === 0;
  const standing = tab.startsWith("sprint:") && sprintName ? sprintName : none ? t("ولا حساب مربوط") : !listTab ? (unread ? t("{0} جديدة", { 0: unread }) : t("ما في شي جديد")) : loading && !issues.length ? t("لحظة…") : overdueCount === 1 ? t("وحدة متأخرة") : overdueCount ? t("{0} متأخرة", { 0: overdueCount }) : issues.length ? t("{0} مهمة", { 0: issues.length }) : t("ما في شي عليك");

  const title = (
    <h1 className="home-title">
      {t("شغلي.")} <span style={{ color: "var(--color-ink-muted)" }}>{standing}</span>
    </h1>
  );

  if (none || (accountsList.error && !accountsList.data)) {
    return (
      <div className="home home-slim">
        <div className="home-top pb-6">
          <PageScene person="work" />
          {title}
        </div>
        <div className="page-panel p-6">
          {none ? (
            <>
              <p className="max-w-[60ch]">{t("اربط حساب Jira أو GitHub أو GitLab أو Linear أو غيرها، وهون بتشوف كل المهام المسندة إلك بتفاصيلها.")}</p>
              <button type="button" className="tap tap-text tap-go mt-4" onClick={() => navigate("/integrations")}>
                {t("اربط حساب")}
              </button>
            </>
          ) : (
            <LoadFailed text={t("ما قدرت أحمّل الربط.")} error={accountsList.error} onRetry={() => void accountsList.refresh()} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="work-page">
      <div className="work" data-picked={picked && current !== null} data-board={board}>
        <div className="home-top work-top">
          <PageScene person="work" cheer={cheer} />
          {title}
          <div className="work-tabs">
            <BoxTabs tabs={tabs} value={tab} onChange={switchTab} label={t("شغلي")} controls="work-list" />
            {extras.length > 1 && (
              <ActionMenu
                title={t("السبرنت وقوائمك المحفوظة")}
                className="tap on-bg"
                trigger={<DotsIcon className="h-[18px] w-[18px]" />}
                items={extras.map((x) => ({ id: x.id, label: x.label, icon: <x.Icon className="h-4 w-4" />, on: x.id === tab, run: () => switchTab(x.id) }))}
              />
            )}
          </div>
        </div>

        <section id="work-list" className="work-list" data-first={tab === "mine"} aria-label={tabs.find((x) => x.id === tab)?.label} aria-busy={loading || refreshing}>
          {listTab && (
            <div className="flex items-center gap-0.5 p-[7px] pb-0">
              <label className="work-find">
                <SearchIcon className="h-4 w-4 shrink-0" />
                <input
                  ref={searchRef}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.preventDefault();
                    if (search) setSearch("");
                    else e.currentTarget.blur();
                  }}
                  placeholder={t("دوّر بالمهام")}
                  aria-label={t("دوّر بالعنوان أو المفتاح أو المشروع أو الوسم")}
                  title={t("دوّر بالعنوان أو المفتاح أو المشروع أو الوسم")}
                  dir={fieldDir(search)}
                />
                {search && (
                  <button type="button" onClick={() => setSearch("")} aria-label={t("مسح")}>
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </label>
              <ActionMenu
                title={t("رتّب وفلتر")}
                trigger={refreshing ? <RefreshIcon className="loop-spin h-[17px] w-[17px]" /> : <AdjustIcon className="h-[18px] w-[18px]" style={narrowed && !search.trim() ? { color: "var(--color-accent)" } : undefined} />}
                items={filters}
              />
              <button type="button" className="tap" aria-label={t("مهمة جديدة")} title={t("مهمة جديدة (Ctrl+N)")} onClick={() => setCreating({ parent: null })}>
                <PlusIcon className="h-[18px] w-[18px]" />
              </button>
            </div>
          )}

          {ticked.size > 0 && (
            <div className="work-ticked">
              {asking ? (
                <form
                  className="flex w-full items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (asking.value.trim()) void bulk(asking.action, asking.value.trim());
                    setAsking(null);
                  }}
                >
                  <input
                    autoFocus
                    value={asking.value}
                    onChange={(e) => setAsking({ ...asking, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key !== "Escape") return;
                      e.preventDefault();
                      setAsking(null);
                    }}
                    placeholder={asking.action === "add_label" ? t("الوسم") : t("التعليق")}
                    aria-label={asking.action === "add_label" ? t("الوسم") : t("التعليق")}
                    className="input h-8 min-w-0 flex-1 py-0 text-[13px]"
                    dir={fieldDir(asking.value)}
                  />
                  <button type="submit" className="tap tap-m tap-text tap-go">
                    {t("طبّق")}
                  </button>
                </form>
              ) : (
                <>
                  <span className="flex-1">{t("{0} محدّدة", { 0: ticked.size })}</span>
                  <button type="button" className="tap tap-m tap-text" onClick={() => void bulk("complete")}>
                    {t("خلصت")}
                  </button>
                  <ActionMenu
                    title={t("أكتر")}
                    className="tap tap-m"
                    trigger={<DotsIcon className="h-4 w-4" />}
                    items={[
                      { id: "me", label: t("أسندها إلي"), run: () => void bulk("assign_me") },
                      { id: "label", label: t("أضف وسم"), run: () => setAsking({ action: "add_label", value: "" }) },
                      { id: "say", label: t("علّق عليها"), run: () => setAsking({ action: "comment", value: "" }) },
                    ]}
                  />
                  <button type="button" className="tap tap-m" onClick={() => setTicked(new Set())} aria-label={t("إلغاء التحديد")}>
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          )}

          <div ref={listRef} className="jobs-rows">
            {error && <LoadFailed className="mb-2 !rounded-[10px]" text={error} onRetry={() => void load(true)} />}
            {loading ? (
              <div className="flex flex-col gap-1.5 p-1.5" aria-hidden>
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-12 !rounded-[10px]" />
                ))}
              </div>
            ) : tab === "notices" ? (
              <Notices
                notices={notices}
                current={currentId}
                onOpen={(notice) => void openNotice(notice)}
                onReadAll={() => {
                  setNotices((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
                  markNoticesRead("all").catch((e) => notifyFailed(t("ما زبط"), e));
                }}
              />
            ) : filtered.length === 0 ? (
              !error && <p className="px-3 py-8 text-[13.5px] text-[var(--color-ink-muted)]">{tab === "reviews" && !narrowed ? t("ما في طلبات مراجعة بانتظارك.") : narrowed ? t("ما في مهام مطابقة.") : t("ما في شي هون. استمتع بيومك.")}</p>
            ) : board ? (
              <Board
                issues={filtered}
                selected={picked ? currentId : null}
                onOpen={pick}
                onMoved={(issue, status, category) => setIssues((prev) => prev.map((i) => (issueId(i) === issueId(issue) ? { ...i, status, status_category: category } : i)))}
              />
            ) : (
              <>
                {groups.map((group) => (
                  <section key={group.id}>
                    {group.label && (
                      <h2 className="line-day" style={group.late ? { color: "var(--color-danger)" } : undefined}>
                        <bdi>{group.label}</bdi>
                      </h2>
                    )}
                    <ul>
                      {group.items.map((issue) => {
                        const id = issueId(issue);
                        return <IssueRow key={id} issue={issue} active={id === currentId} checked={ticked.has(id)} selecting={ticked.size > 0} dated={arrange !== "due"} onOpen={pick} onToggle={toggle} />;
                      })}
                    </ul>
                  </section>
                ))}
                {tab === "mine" && issues.length >= limit && (
                  <button type="button" className="tap tap-text mx-auto my-2 flex" onClick={() => setLimit((l) => l + PAGE)}>
                    {t("حمّل أكتر")}
                  </button>
                )}
              </>
            )}
          </div>
        </section>

        <section className="work-detail" aria-label={current ? current.title : t("التفاصيل")}>
          {current ? (
            <IssuePanel
              key={currentId}
              summary={current}
              account={accounts.find((a) => a.id === current.integration_id)}
              onClose={() => setPicked(false)}
              onChanged={changed}
              onDone={() => setCheer((n) => n + 1)}
              onDiscuss={(issue) => {
                queueChatMessage(`#${issue.key} `);
                navigate("/chat");
              }}
              onRunTask={runTask}
              onAddSubtask={(issue) => setCreating({ parent: issue })}
            />
          ) : (
            !loading && <p className="m-auto text-[13.5px] text-[var(--color-ink-muted)]">{listTab ? t("ولا وحدة مختارة") : t("اختار تنبيه لتشوف عن شو هو")}</p>
          )}
        </section>
      </div>

      {creating && (
        <CreateIssue
          accounts={accounts}
          parent={creating.parent}
          onClose={() => setCreating(null)}
          onCreated={(issue) => {
            setCreating(null);
            notify({ type: "success", title: t("انعملت {0}", { 0: issue.key }), description: issue.title });
            if (tab === "mine") setIssues((prev) => [issue, ...prev]);
            pick(issue);
          }}
        />
      )}
    </div>
  );
}
