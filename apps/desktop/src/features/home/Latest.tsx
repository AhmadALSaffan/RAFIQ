/**
 * Under Home's box: the newest things of the kind that's chosen, each drawn from itself — a
 * chat by its last words, a document by its first lines, a design by its page. Only the
 * chosen kind's list is asked for. With nothing made yet, a few first ideas stand here.
 */

import { memo, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { MotionProjectSummary } from "../../lib/api";
import { useCell, type Cell } from "../../lib/cached";
import { designsCell, documentsCell, inWorkspace, modelsCell, motionCell, saidCell, schedulesCell } from "../../lib/lists";
import type { ChatSummary, DesignSummary, LlmModel, MadeDocument, Schedule } from "../../lib/types";
import { bigClock, parseUtc, timeAgo, upcomingDay } from "../../lib/time";
import { saveCopy } from "../../lib/saveFile";
import { notifyFailed } from "../../lib/toast";
import { Skeleton } from "../../components/easy/skeleton";
import { BrandMark } from "../../components/BrandMark";
import { Illustration } from "../../components/Illustration";
import { LoadFailed } from "../../components/ui";
import { BoltIcon, ChatIcon, ClockIcon, DownloadIcon, FileIcon, LayoutIcon, MovieIcon, SpinnerIcon } from "../../components/Icons";
import { chatsCell, useChats } from "../chat/chatStore";
import { extOf, FILE_COLORS } from "../chat/FileCard";
import { previewOf } from "../chat/filePreview";
import { DesignThumb } from "../design/DesignThumb";
import { ReelFace } from "../motion/ReelFace";
import { describeSchedule, isEvent } from "../tasks/when";
import { ideasFor, lengthOf, type DesignKind, type Make } from "./makes";
import { t } from "../../i18n";

/** Two rows on a full window; a design runs its own page, so one row of those. */
const SHOWN = 6;
const DESIGNS_SHOWN = 3;

export const MAKE_ICONS = { chat: ChatIcon, doc: FileIcon, design: LayoutIcon, video: MovieIcon, schedule: ClockIcon } as const;

interface LatestProps {
  make: Make;
  design: DesignKind;
  workspaceId: string | null;
  onIdea: (text: string) => void;
  onTemplates: () => void;
}

export const Latest = memo(function Latest(props: LatestProps) {
  if (props.make === "chat") return <Chats {...props} />;
  if (props.make === "doc") return <Documents {...props} />;
  if (props.make === "design") return <Designs {...props} />;
  if (props.make === "video") return <Videos {...props} />;
  return <Schedules {...props} />;
});

/** The heading, and then the tiles, their outline while they load, or the first ideas. */
function Part<T extends { id: string }>({
  make,
  title,
  items,
  error,
  retry,
  all,
  onIdea,
  children,
}: {
  make: Make;
  title: string;
  /** Undefined until the list is here. */
  items: T[] | undefined;
  error?: Error | null;
  retry: () => void;
  all?: { label: string; open: () => void; /** Also there when the list is empty. */ always?: boolean };
  onIdea: (text: string) => void;
  children: (item: T) => ReactNode;
}) {
  const Icon = MAKE_ICONS[make];
  const empty = items?.length === 0;
  return (
    <section className="min-w-0" aria-labelledby="home-latest">
      <div className="mb-3 flex min-h-8 items-center gap-3">
        <h2 id="home-latest" className="me-auto text-base font-bold">
          {empty ? t("أفكار للبداية") : title}
        </h2>
        {all && (!empty || all.always) && (
          <button type="button" className="tap tap-s tap-text" onClick={all.open}>
            {all.label}
          </button>
        )}
      </div>
      {!items && error ? (
        <LoadFailed text={t("في أشياء ما قدرت أحمّلها.")} error={error} onRetry={retry} />
      ) : !items ? (
        <div className="home-tiles" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <Skeleton className="aspect-[16/10] !rounded-[14px]" />
              <Skeleton className="mt-3 h-3.5 w-3/4" />
              <Skeleton className="mt-2 h-3 w-1/3" />
            </div>
          ))}
        </div>
      ) : empty ? (
        <div className="flex items-end gap-4">
          <ul className="-mx-3 flex-1">
            {ideasFor(make).map((idea, i) => (
              <li key={idea}>
                <button type="button" className="home-idea" style={{ ["--i" as string]: i }} onClick={() => onIdea(idea)}>
                  <Icon className="h-[17px] w-[17px] shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                  {idea}
                </button>
              </li>
            ))}
          </ul>
          <Illustration scene="search" size={150} className="hidden shrink-0 sm:block" />
        </div>
      ) : (
        <ul className="home-tiles">
          {items.map((item, i) => (
            <li key={item.id} className="home-tile" style={{ ["--i" as string]: i }}>
              {children(item)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Tile({ open, pic, name, sub, hint }: { open: () => void; pic: ReactNode; name: string; sub: ReactNode; hint?: string }) {
  return (
    <button type="button" onClick={open} title={hint}>
      {pic}
      <span className="tile-name block truncate" dir="auto">
        {name}
      </span>
      <span className="tile-sub num block truncate">{sub}</span>
    </button>
  );
}

const again = <T,>(list: Cell<T>) => () => void list.refresh({ anew: true }).catch(() => undefined);

function Chats({ make, workspaceId, onIdea }: LatestProps) {
  const navigate = useNavigate();
  const { chats, loading } = useChats(workspaceId);
  const { error } = useCell(chatsCell);
  const { data: lines } = useCell(saidCell(workspaceId));
  const { data: models } = useCell(modelsCell);
  const makers = useMemo(() => new Map<string | null, LlmModel>((models ?? []).map((m) => [m.id, m])), [models]);
  const said = useMemo(() => new Map((lines ?? []).map((x) => [x.id, x.said])), [lines]);
  const newest = useMemo(
    () =>
      loading
        ? undefined
        : chats
            .filter((c) => !c.archived_at && c.message_count > 0)
            .sort((a, b) => parseUtc(b.updated_at).getTime() - parseUtc(a.updated_at).getTime())
            .slice(0, SHOWN),
    [chats, loading],
  );
  return (
    <Part<ChatSummary> make={make} title={t("كمّل من وين وقفت")} items={newest} error={error} retry={again(chatsCell)} all={{ label: t("كل المحادثات"), open: () => navigate("/chat") }} onIdea={onIdea}>
      {(c) => (
        <Tile
          open={() => navigate(`/chat/${c.id}`)}
          name={c.title}
          sub={c.streaming ? t("عم يكتب الرد") : timeAgo(c.updated_at)}
          pic={
            <span className="tile-pic block">
              <span className="tile-said" dir="auto">
                {said.get(c.id) ?? ""}
              </span>
              {makers.has(c.model_id) && (
                <span className="tile-maker">
                  <BrandMark provider={makers.get(c.model_id)!.provider} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate" dir="auto">
                    {makers.get(c.model_id)!.name}
                  </span>
                </span>
              )}
            </span>
          }
        />
      )}
    </Part>
  );
}

function DocumentFace({ doc }: { doc: MadeDocument }) {
  const ext = extOf(doc.name);
  const peek = useMemo(() => previewOf(doc.tool, doc.args, ext), [doc, ext]);
  const slides = doc.tool === "slides_write";
  const [first, ...rest] = peek?.rows ?? [];
  return (
    <span className="tile-pic doc-face" style={{ ["--badge" as string]: FILE_COLORS[ext] ?? "#4b5a6b" }} aria-hidden>
      <span className="doc-page block" data-wide={slides || (peek?.columns ?? 0) > 1} dir="auto">
        {peek && peek.columns > 1 ? (
          [peek.head ?? [], ...peek.rows].slice(0, 9).map((row, i) => (
            <span key={i} className="doc-row" data-head={i === 0}>
              {Array.from({ length: peek.columns }, (_, j) => (
                <span key={j}>{row[j] ?? ""}</span>
              ))}
            </span>
          ))
        ) : (
          <>
            {first && <b dir="auto">{first[0]}</b>}
            {rest.slice(0, 9).map((row, i) => (
              <span key={i} className="block truncate" dir="auto">
                {row[0]}
              </span>
            ))}
          </>
        )}
      </span>
      <span className="doc-ext" dir="ltr">
        {(ext || "txt").toUpperCase()}
      </span>
    </span>
  );
}

function SaveButton({ doc }: { doc: MadeDocument }) {
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await saveCopy(doc.dir, doc.path);
    } catch (e) {
      notifyFailed(t("ما قدرت أنزّل الملف"), e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="tap tap-m tile-save" disabled={busy} aria-busy={busy} onClick={() => void save()} aria-label={`${t("نزّل")}: ${doc.name}`} title={t("نزّل")}>
      {busy ? <SpinnerIcon className="h-4 w-4" /> : <DownloadIcon className="h-4 w-4" />}
    </button>
  );
}

function Documents({ make, workspaceId, onIdea, onTemplates }: LatestProps) {
  const navigate = useNavigate();
  const list = documentsCell(workspaceId);
  const { data, error } = useCell(list);
  return (
    <Part<MadeDocument> make={make} title={t("آخر المستندات")} items={data?.slice(0, SHOWN)} error={error} retry={again(list)} all={{ label: t("قوالب جاهزة"), open: onTemplates, always: true }} onIdea={onIdea}>
      {(doc) => (
        <>
          <Tile open={() => navigate(`/chat/${doc.chat_id}`)} hint={t("افتح المحادثة: {0}", { 0: doc.chat_title })} name={doc.name} sub={timeAgo(doc.made_at)} pic={<DocumentFace doc={doc} />} />
          <SaveButton doc={doc} />
        </>
      )}
    </Part>
  );
}

function Designs({ make, design, workspaceId, onIdea }: LatestProps) {
  const navigate = useNavigate();
  const { data, error } = useCell(designsCell);
  const items = useMemo(() => inWorkspace(data, workspaceId)?.slice(0, DESIGNS_SHOWN), [data, workspaceId]);
  return (
    <Part<DesignSummary> make={make} title={t("آخر التصاميم")} items={items} error={error} retry={again(designsCell)} all={{ label: t("كل التصاميم"), open: () => navigate(design === "app" ? "/designs?type=board" : "/designs") }} onIdea={onIdea}>
      {(d) => (
        <Tile open={() => navigate(`/designs/${d.id}`)} name={d.title} sub={`${d.board ? t("تطبيق") : t("موقع")} · ${timeAgo(d.updated_at)}`} pic={<DesignThumb design={d} className="tile-pic" />} />
      )}
    </Part>
  );
}

function Videos({ make, workspaceId, onIdea }: LatestProps) {
  const navigate = useNavigate();
  const { data, error } = useCell(motionCell);
  const items = useMemo(() => inWorkspace(data, workspaceId)?.slice(0, SHOWN), [data, workspaceId]);
  return (
    <Part<MotionProjectSummary> make={make} title={t("آخر الفيديوهات")} items={items} error={error} retry={again(motionCell)} all={{ label: t("كل الفيديوهات"), open: () => navigate("/motion") }} onIdea={onIdea}>
      {(p) => (
        <Tile
          open={() => navigate(`/motion/${p.id}`)}
          name={p.title}
          sub={timeAgo(p.updated_at)}
          pic={
            <span className="tile-pic block">
              <ReelFace id={p.id} width={p.width} height={p.height} />
              <span className="tile-length num" dir="ltr">
                {lengthOf(p.duration)}
              </span>
            </span>
          }
        />
      )}
    </Part>
  );
}

function Schedules({ make, onIdea }: LatestProps) {
  const navigate = useNavigate();
  const { data, error } = useCell(schedulesCell);
  const items = useMemo(() => {
    const at = (s: Schedule) => (s.next_run_at ? parseUtc(s.next_run_at).getTime() : Infinity);
    return data
      ?.filter((s) => s.enabled)
      .sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))
      .slice(0, SHOWN);
  }, [data]);
  const open = () => navigate("/tasks?view=schedules");
  return (
    <Part<Schedule> make={make} title={t("المواعيد الجاية")} items={items} error={error} retry={again(schedulesCell)} all={{ label: t("كل المواعيد"), open, always: Boolean(data?.length) }} onIdea={onIdea}>
      {(s) => (
        <Tile
          open={open}
          name={s.title}
          sub={describeSchedule(s)}
          pic={
            <span className="tile-pic tile-hour grid place-content-center justify-items-center gap-1 text-center">
              {s.next_run_at && !isEvent(s.kind) ? (
                <>
                  <span className="num text-[34px] font-bold leading-tight" style={{ fontFamily: "var(--font-display)" }} dir="ltr">
                    {bigClock(s.next_run_at)}
                  </span>
                  <span className="tile-sub num">{upcomingDay(s.next_run_at)}</span>
                </>
              ) : (
                <BoltIcon className="h-7 w-7" style={{ color: "var(--color-accent)" }} />
              )}
            </span>
          }
        />
      )}
    </Part>
  );
}
