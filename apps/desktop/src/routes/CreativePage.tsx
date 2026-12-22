/**
 * The creative hub: four tall doors — sites, apps, videos, notes. The one you're at opens with
 * its last work, a way to start a new one and the whole list; the others stay a name and the
 * person who does it. The last one opened is open when you come back.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { MotionProjectSummary, NoteEntry } from "../lib/api";
import { useCell } from "../lib/cached";
import { designsCell, inWorkspace, motionCell, notesCell } from "../lib/lists";
import { useCurrentWorkspaceId } from "../lib/workspace";
import { timeAgo } from "../lib/time";
import type { DesignSummary } from "../lib/types";
import { LoadFailed } from "../components/ui";
import { BoardIcon, GlobeIcon, MovieIcon, NotebookIcon, PlusIcon } from "../components/Icons";
import { Illustration, type Scene } from "../components/Illustration";
import { Skeleton } from "../components/easy/skeleton";
import { DesignThumb } from "../features/design/DesignThumb";
import { Tile } from "../features/home/Latest";
import { lengthOf } from "../features/home/makes";
import { ReelFace } from "../features/motion/ReelFace";
import { t } from "../i18n";

type DoorId = "sites" | "apps" | "video" | "notes";
interface Work {
  key: string;
  to: string;
  name: string;
  sub: string;
  pic: ReactNode;
}
interface Door {
  id: DoorId;
  title: string;
  text: string;
  Icon: typeof GlobeIcon;
  person: Scene;
  /** Undefined until its list is here. */
  works: Work[] | undefined;
  count: number;
  all: string;
  create: string;
  newLabel: string;
}

const SHOWN = 3;
/** Resting on a door this long opens it: passing over one doesn't. */
const REST_MS = 130;
let lastOpen: DoorId | null = null;

/** A note's mtime (seconds or milliseconds since 1970) as an ISO date for timeAgo. */
function noteDate(mtime: number): string {
  return new Date(mtime > 1e12 ? mtime : mtime * 1000).toISOString();
}

const designWork = (d: DesignSummary): Work => ({ key: d.id, to: `/designs/${d.id}`, name: d.title, sub: timeAgo(d.updated_at), pic: <DesignThumb design={d} className="tile-pic" /> });
const videoWork = (p: MotionProjectSummary): Work => ({
  key: p.id,
  to: `/motion/${p.id}`,
  name: p.title,
  sub: timeAgo(p.updated_at),
  pic: (
    <span className="tile-pic block">
      <ReelFace id={p.id} width={p.width} height={p.height} />
      <span className="tile-length num" dir="ltr">
        {lengthOf(p.duration)}
      </span>
    </span>
  ),
});
const noteWork = (n: NoteEntry): Work => ({
  key: n.path,
  to: `/notes?path=${encodeURIComponent(n.path)}`,
  name: n.title || n.name,
  sub: timeAgo(noteDate(n.mtime)),
  pic: (
    <span className="tile-pic block">
      <span className="tile-said" dir="auto">
        {n.excerpt || n.title || n.name}
      </span>
    </span>
  ),
});

export function CreativePage() {
  const navigate = useNavigate();
  const workspaceId = useCurrentWorkspaceId();
  const [designsList, motionList, notesList] = [useCell(designsCell), useCell(motionCell), useCell(notesCell)];
  const designs = useMemo(() => inWorkspace(designsList.data, workspaceId), [designsList.data, workspaceId]);
  const videos = useMemo(() => inWorkspace(motionList.data, workspaceId), [motionList.data, workspaceId]);
  const notes = useMemo(() => notesList.data?.items.filter((i) => i.kind === "note").sort((a, b) => b.mtime - a.mtime), [notesList.data]);
  const failed = [designsList, motionList, notesList].filter((l) => l.error && !l.data);

  const sites = designs?.filter((d) => !d.board);
  const apps = designs?.filter((d) => d.board);
  const doors: Door[] = [
    {
      id: "sites",
      title: t("المواقع"),
      text: t("صمّم موقع أو صفحة هبوط أو لوحة تحكم، وشوفها قبل ما تبرمجها."),
      Icon: GlobeIcon,
      person: "designs",
      works: sites?.slice(0, SHOWN).map(designWork),
      count: sites?.length ?? 0,
      all: "/designs",
      create: "/designs?new=1",
      newLabel: t("تصميم جديد"),
    },
    {
      id: "apps",
      title: t("التطبيقات"),
      text: t("شاشات تطبيق موبايل على لوحة وحدة: الهوية أولاً، وكل شاشة بإطار جوال."),
      Icon: BoardIcon,
      person: "welcome",
      works: apps?.slice(0, SHOWN).map(designWork),
      count: apps?.length ?? 0,
      all: "/designs?type=board",
      create: "/designs?type=board&new=1",
      newLabel: t("تطبيق جديد"),
    },
    {
      id: "video",
      title: t("الفيديو"),
      text: t("فيديوهات وموشن قرافك — 2D و 3D — بتحكي للموديل وهو بيبنيها."),
      Icon: MovieIcon,
      person: "motion",
      works: videos?.slice(0, SHOWN).map(videoWork),
      count: videos?.length ?? 0,
      all: "/motion",
      create: "/motion?new=1",
      newLabel: t("فيديو جديد"),
    },
    {
      id: "notes",
      title: t("الملاحظات"),
      text: t("اكتب أفكارك وملفاتك بـ Markdown، ورفيق بيساعدك ترتبها."),
      Icon: NotebookIcon,
      person: "work",
      works: notes?.slice(0, SHOWN).map(noteWork),
      count: notes?.length ?? 0,
      all: "/notes",
      create: "/notes?new=1",
      newLabel: t("ملاحظة جديدة"),
    },
  ];

  const [open, setOpen] = useState<DoorId>(lastOpen ?? "sites");
  // What's behind a door is drawn once it was opened, and stays drawn after.
  const [opened, setOpened] = useState<ReadonlySet<DoorId>>(() => new Set([open]));
  const rest = useRef(0);
  useEffect(() => () => clearTimeout(rest.current), []);
  function go(id: DoorId) {
    clearTimeout(rest.current);
    lastOpen = id;
    setOpen(id);
    setOpened((was) => (was.has(id) ? was : new Set(was).add(id)));
  }

  return (
    <div className="doors-page">
      <h1 className="sr-only">{t("المركز الإبداعي")}</h1>
      {failed.length > 0 && <LoadFailed className="mb-2.5" text={t("في أشياء ما قدرت أحمّلها.")} error={failed[0].error} onRetry={() => failed.forEach((l) => void l.refresh())} />}
      <div className="doors">
        {doors.map((d, i) => (
          <section
            key={d.id}
            className="door"
            data-open={d.id === open}
            style={{ ["--i" as string]: i }}
            aria-label={d.title}
            onPointerEnter={(e) => {
              if (e.pointerType !== "mouse") return;
              clearTimeout(rest.current);
              rest.current = window.setTimeout(() => go(d.id), REST_MS);
            }}
            onPointerLeave={() => clearTimeout(rest.current)}
          >
            <button type="button" className="door-shut" inert={d.id === open} aria-expanded={d.id === open} onClick={() => go(d.id)}>
              <d.Icon />
              {d.title}
            </button>
            <div className="door-person">
              <Illustration scene={d.person} size={190} />
            </div>
            <div className="door-full" inert={d.id !== open}>
              <h2>{d.title}</h2>
              <p>{d.text}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className="tap tap-text tap-go" onClick={() => navigate(d.create)}>
                  <PlusIcon className="h-4 w-4" />
                  {d.newLabel}
                </button>
                {(d.count > 0 || !d.works) && (
                  <button type="button" className="tap tap-text tap-field" onClick={() => navigate(d.all)}>
                    {t("افتح الكل")}
                    {d.count > 0 && <span className="num opacity-60">{d.count}</span>}
                  </button>
                )}
              </div>
              <ul className="door-works">
                {!d.works
                  ? !failed.length && [0, 1].map((n) => <Skeleton key={n} className="aspect-[16/10] !rounded-[14px]" />)
                  : opened.has(d.id) &&
                    d.works.map((w, n) => (
                      <li key={w.key} className="home-tile" style={{ ["--i" as string]: n + 3 }}>
                        <Tile open={() => navigate(w.to)} name={w.name} sub={w.sub} pic={w.pic} />
                      </li>
                    ))}
              </ul>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
